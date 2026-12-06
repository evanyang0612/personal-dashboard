#!/usr/bin/env node
/*
  重要郵件通知 — 每 30 分鐘 (launchd com.example.mail-watch)
  ========================================================
  scripts/fetch_mail.py 讀個人 Gmail 收件匣新信 (唯讀) → Claude Haiku 分級 (lib/mail.js)
    🔴 馬上推 Telegram，附按鈕：📌 加到待辦 (mt:<id>) · 🔕 不重要 (mm:<id>，之後這個寄件人降成 ⚪)
       按鈕由 Telegram 機器人 (scripts/bot.js) 處理。
    🟡 08:00、18:00 整理一則
    ⚪ 只在面板 📧 郵件頁
  狀態：data/mail/state.json (已處理的 id、14 天的分級結果、上次整理時間；本程式寫)
        data/mail/rules.json  (寄件人規則；機器人的「不重要」按鈕寫，本程式只讀)
  信件內容送 Claude 分級，不送其他地方；只在本機保留 14 天的摘要。

  執行：
    node scripts/mail-watch.js            # 正常 (launchd)
    node scripts/mail-watch.js --dry-run  # 只印分級結果，不推、不記
    node scripts/mail-watch.js --init     # 第一次：把近 2 天的信分級記下來，不推 (避免一次推一堆舊信)
  網路不通 (Mac 剛醒) 就安靜結束，下次再試；不推錯誤通知。
*/

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const M = require("../lib/mail");

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "data", "mail");
const STATE = path.join(DIR, "state.json");
const RULES = path.join(DIR, "rules.json");
const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const INIT = args.includes("--init");
const MODEL = process.env.MAIL_MODEL || "claude-haiku-5-5";
const log = (...a) => console.log(new Date().toISOString(), ...a);

const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return def; } };
function writeJson(f, x) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + ".tmp", JSON.stringify(x, null, 1));
  fs.renameSync(f + ".tmp", f);
}

function loadEnv() {
  const f = path.join(ROOT, ".env");
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

function fetchMail(seen) {
  const r = spawnSync("/usr/bin/python3", ["-I", path.join(__dirname, "fetch_mail.py")],
    { input: JSON.stringify({ seen, days: 2 }), encoding: "utf8", timeout: 180000 });
  const line = (r.stdout || "").trim().split("\n").pop();
  let j;
  try { j = JSON.parse(line); } catch { throw Object.assign(new Error(`讀信失敗：${(r.stderr || r.stdout || "").slice(-300)}`), { offline: /gaierror|nodename|timed out|Network is unreachable|Connection refused/.test(r.stderr || "") }); }
  if (j.error) throw new Error(j.error);
  return j;
}

async function classify(mails) {
  const Anthropic = require("@anthropic-ai/sdk").default;
  const client = new Anthropic({ timeout: 120_000, maxRetries: 4 });
  const today = new Date().toISOString().slice(0, 10);
  const out = new Map();
  for (let i = 0; i < mails.length; i += 20) {
    const batch = mails.slice(i, i + 20);
    const res = await client.messages.create({
      model: MODEL, max_tokens: 8000, system: M.SYSTEM,
      output_config: { format: { type: "json_schema", schema: M.SCHEMA } },
      messages: [{ role: "user", content: M.userPrompt(batch, today) }],
    });
    if (res.stop_reason === "refusal") throw new Error("Claude 拒答");
    log(`Claude ${res.model}: ${batch.length} 封，in ${res.usage.input_tokens} / out ${res.usage.output_tokens} tokens`);
    const j = JSON.parse(res.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
    for (const c of j.mails || []) out.set(String(c.id), c);
  }
  return out;
}

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description}`);
  return j.result;
}
const send = (text, extra = {}) => tg("sendMessage", { chat_id: process.env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

async function main() {
  loadEnv();
  require("../lib/keychain").fillEnv(["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY"]);
  const now = Date.now();
  let st = readJson(STATE, null);
  const first = st == null;
  st = st || { seen: [], items: [], lastDigestAt: null };
  if (!fs.existsSync(RULES) && !DRY) writeJson(RULES, M.DEFAULT_RULES);
  const rules = readJson(RULES, M.DEFAULT_RULES);

  const got = fetchMail(st.seen);
  const own = got.mails.filter((m) => m.self).map((m) => m.id);
  const mails = got.mails.filter((m) => !m.self);
  log(`收件匣近 2 天 ${got.checked} 封，新的 ${mails.length} 封`);

  const cls = mails.length ? await classify(mails) : new Map();
  const items = mails.map((m) => {
    const c = cls.get(m.id);
    const { text, ...rest } = m; // 內文不留
    return { ...rest, date: m.date || now, level: M.level(m, c, rules), summary: c?.summary || m.subject, action: c?.action || "", due: c?.due || null, at: now };
  });

  if (DRY) {
    for (const it of items) console.log(`${{ red: "🔴", yellow: "🟡", gray: "⚪" }[it.level]} ${it.replied ? "↩️ " : ""}${it.fromAddr} — ${it.summary}${it.action ? ` 👉 ${it.action}` : ""}${it.due ? ` (${it.due})` : ""}`);
    return;
  }

  const quiet = INIT || first; // 第一次不推舊信
  if (!quiet) {
    for (const it of items.filter((x) => x.level === "red")) {
      await send(M.alertText(it), { reply_markup: { inline_keyboard: [[
        { text: "✅ 已處理", callback_data: `md:${it.id}` }, { text: "📌 加到待辦", callback_data: `mt:${it.id}` },
        { text: "🔕 不重要", callback_data: `mm:${it.id}` },
      ]] } });
      it.notified = now;
    }
  }
  st = M.remember(st, [...own, ...mails.map((m) => m.id)], items, now);

  // 🟡 整理：08:00、18:00
  if (quiet) st.lastDigestAt = now;
  const slot = M.digestSlot(st.lastDigestAt, now);
  if (slot) {
    const pending = st.items.filter((x) => x.level === "yellow" && !x.digested);
    const text = M.digestText(pending, new Date(slot).getHours() < 12 ? "早上" : "傍晚");
    if (text) await send(text);
    for (const x of pending) x.digested = now;
    st.lastDigestAt = now;
    log(`整理 ${pending.length} 封`);
  }
  writeJson(STATE, st);
  const n = (l) => items.filter((x) => x.level === l).length;
  log(`分級：🔴 ${n("red")} 🟡 ${n("yellow")} ⚪ ${n("gray")}${quiet ? "（第一次，不推）" : ""}`);
}

main().catch((e) => {
  if (e.offline) { log("網路不通，下次再試"); process.exit(0); }
  log("失敗", e.stack || e);
  process.exit(1);
});
