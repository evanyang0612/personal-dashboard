#!/usr/bin/env node
/*
  Telegram 機器人 (常駐) — 核心邏輯在 lib/bot.js
  ==============================================
  launchd：~/Library/LaunchAgents/com.example.stock-order-bot.plist (KeepAlive)
  用 long polling 收你按的按鈕 / 指令；只理會 TELEGRAM_CHAT_ID 本人。
  核心：/todo、/todos、郵件通知的按鈕。私人模組 private/bot.js 存在時再掛上交易外掛
  (/plan、/test、/broker…；開源版沒有)。
  狀態：data/bot-state.json (Telegram offset)
  手動跑：node scripts/bot.js
*/
const fs = require("fs");
const path = require("path");
const { createBot } = require("../lib/bot");

const ROOT = path.join(__dirname, "..");
const BOT_STATE = path.join(ROOT, "data", "bot-state.json");
const BASE = "http://127.0.0.1:3456";

function loadEnv() {
  const f = path.join(ROOT, ".env");
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    const k = t.slice(0, eq).trim();
    if (!(k in process.env)) process.env[k] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
}


// Telegram offset (下一個要拿的 update)。舊版存在 data/orders.json，第一次跑從那裡接
function loadOffset() {
  for (const f of [BOT_STATE, path.join(ROOT, "data", "orders.json")]) {
    try { const o = JSON.parse(fs.readFileSync(f, "utf8")).offset; if (o) return o; } catch {}
  }
  return 0;
}
function saveOffset(offset) {
  fs.mkdirSync(path.dirname(BOT_STATE), { recursive: true });
  fs.writeFileSync(BOT_STATE + ".tmp", JSON.stringify({ offset }) + "\n");
  fs.renameSync(BOT_STATE + ".tmp", BOT_STATE);
}

async function main() {
  loadEnv();
  require("../lib/keychain").fillEnv(["TELEGRAM_BOT_TOKEN"]);
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("缺少 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID");

  const tg = async (method, body, timeoutMs = 20000) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json();
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description}`);
    return j.result;
  };

  // 交易外掛 (私人模組)：有才掛
  const trade = require("../lib/private").load("bot.js")?.({ ROOT, BASE }) || null;

  const bot = createBot({
    chatId, tg,
    // 重要郵件 (scripts/mail-watch.js 推的通知)：state 唯讀；規則由這裡寫
    mailItem: (id) => {
      try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", "mail", "state.json"), "utf8")).items.find((x) => x.id === id) || null; }
      catch { return null; }
    },
    mailDone: async (id) => {
      const r = await fetch(`${BASE}/api/mail`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "done", id }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`標已處理失敗 HTTP ${r.status}`);
    },
    muteSender: (addr) => {
      const f = path.join(ROOT, "data", "mail", "rules.json");
      const M = require("../lib/mail");
      let rules = M.DEFAULT_RULES;
      try { rules = JSON.parse(fs.readFileSync(f, "utf8")); } catch {}
      fs.writeFileSync(f + ".tmp", JSON.stringify(M.addRule(rules, "mute", addr), null, 1));
      fs.renameSync(f + ".tmp", f);
    },
    // 待辦：只透過 server 的 /api/todos 讀寫 (data/todos.json 由 server 管)
    todoApi: async (method = "GET", body) => {
      const r = await fetch(`${BASE}/api/todos`, method === "POST"
        ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) }
        : { signal: AbortSignal.timeout(120000) });
      const j = await r.json();
      if (!r.ok || j.status === "error") throw new Error(j.error || `HTTP ${r.status}`);
      return j;
    },
  }, trade ? [trade.plugin] : []);

  await tg("setMyCommands", { commands: [
    ...(trade?.commands || []),
    { command: "todo", description: "新增待辦：/todo 明天 內容 (日期可省略)" },
    { command: "todos", description: "列出待辦" },
  ] }).catch((e) => console.error("setMyCommands:", e.message));
  console.log(`[bot] 啟動 ${new Date().toISOString()}${trade ? " (含交易外掛)" : ""}`);

  let offset = loadOffset();
  for (;;) {
    let updates = [];
    try {
      updates = await tg("getUpdates", { offset, timeout: 50, allowed_updates: ["message", "callback_query"] }, 65000);
    } catch (e) {
      console.error("getUpdates:", e.message);
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    for (const u of updates) {
      // 先推進 offset 再處理：處理到一半當掉也不會重播同一個按鈕 (寧可漏、不可重複下單)
      offset = u.update_id + 1;
      saveOffset(offset);
      try { await bot.handleUpdate(u); }
      catch (e) {
        console.error("handleUpdate:", e.message);
        await tg("sendMessage", { chat_id: chatId, text: `⚠️ 機器人出錯：${e.message}` }).catch(() => {});
      }
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
