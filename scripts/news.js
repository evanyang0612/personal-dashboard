#!/usr/bin/env node
/*
  每日早報 — 股市 / 科技重大新聞摘要，推 Telegram
  ===============================================

  流程：抓 RSS / 鉅亨網 → 只留過去 24h、跨來源去重 → 交給 Claude 挑重點、寫繁中摘要
        (順便標出跟持股 / 觀察名單有關的新聞) → 排版 → 推 Telegram。
  解析與排版的純函式在 lib/news.js (有測試)，這支只負責 I/O。

  執行：
    node scripts/news.js            # 正常跑
    node scripts/news.js --dry-run  # 只印出訊息，不送
    node scripts/news.js --hours=36 # 時間窗 (預設 24h)
    node scripts/news.js --catch-up # 補跑模式 (launchd 每 30 分鐘)：08:00 前或今天已經有摘要就直接結束
    node scripts/news.js --no-push  # 只更新面板 (public/data/news.json)，不推 Telegram

  結果同時寫進 public/data/news.json (保留 14 天)，面板「📰 新聞」頁讀這個檔。

  設定 (.env)：沿用 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID / ANTHROPIC_API_KEY
    NEWS_MODEL=claude-haiku-5-5   # 選填，預設 Haiku 5.5 (一天約 3–5 萬 input tokens，每月 < US$0.2)

  為什麼 08:00 (機器時區 Asia/Tokyo)：美股已收盤兩小時、盤後財報都出來了，
  台股 (09:00 台北 = 10:00 JST) 還沒開。排在 07:30 停損推播之後，兩支互不依賴。

  來源刻意只用公開 RSS / JSON (不需登入、不擋 bot)。某個來源掛了只會少一塊，不會整份失敗；
  全部掛掉或 Claude 失敗才會推一則錯誤通知，讓你知道今天沒早報不是因為沒新聞。
*/

const fs = require("fs");
const path = require("path");
const N = require(path.join(__dirname, "..", "lib", "news"));

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const NO_PUSH = args.includes("--no-push");
const CATCH_UP = args.includes("--catch-up"); // 今天已經有摘要 (或還沒 08:00) 就直接結束
const PAGE_FILE = path.join(ROOT, "public", "data", "news.json");
const HOURS = Number((args.find((a) => a.startsWith("--hours=")) || "").split("=")[1]) || 24;
const UA = "Mozilla/5.0 (stock-dashboard personal news digest)";
const log = (...a) => console.log(new Date().toISOString(), ...a);

const GN = (topic, hl, gl, ceid) => `https://news.google.com/rss/headlines/section/topic/${topic}?hl=${hl}&gl=${gl}&ceid=${ceid}`;
const FEEDS = [
  { source: "CNBC", url: "https://www.cnbc.com/id/100003114/device/rss/rss.html" },
  { source: "CNBC Tech", url: "https://www.cnbc.com/id/19854910/device/rss/rss.html" },
  { source: "Google News 商業", url: GN("BUSINESS", "en-US", "US", "US:en") },
  { source: "Google News 科技", url: GN("TECHNOLOGY", "en-US", "US", "US:en") },
  { source: "Google 新聞 財經", url: GN("BUSINESS", "zh-TW", "TW", "TW:zh-Hant") },
  { source: "Nikkei Asia", url: "https://asia.nikkei.com/rss/feed/nar" },
  { source: "TechCrunch", url: "https://techcrunch.com/feed/" },
  { source: "The Verge", url: "https://www.theverge.com/rss/index.xml" },
  { source: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index" },
  { source: "Hacker News", url: "https://hnrss.org/frontpage?points=300" },
  { source: "鉅亨網", url: "https://api.cnyes.com/media/api/v1/newslist/category/headline?limit=50", json: true },
];

function loadEnv() {
  const f = path.join(ROOT, ".env");
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v && !(k in process.env)) process.env[k] = v;
  }
}

async function fetchSource(f, retry = 1) {
  try {
    return await fetchOnce(f);
  } catch (e) {
    if (retry <= 0) throw e;
    await new Promise((r) => setTimeout(r, 3000));
    return fetchSource(f, retry - 1);
  }
}

async function fetchOnce(f) {
  const r = await fetch(f.url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return f.json ? N.parseCnyes(await r.json()) : N.parseFeed(await r.text(), f.source);
}

// 持股 + 觀察名單 → 讓 Claude 標出相關新聞。只送代號與名稱，不送部位大小。
function myTickers() {
  const read = (p) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8")); } catch { return null; } };
  const held = (read("public/data/portfolio.json")?.positions || []).filter((p) => p.qty > 0).map((p) => `${p.symbol} (${p.name})`);
  const watch = (read("public/data/watchlist.json") || []).map((w) => `${w.ticker} (${w.name})`);
  const symbols = [
    ...(read("public/data/portfolio.json")?.positions || []).filter((p) => p.qty > 0).map((p) => p.symbol),
    ...(read("public/data/watchlist.json") || []).map((w) => w.ticker),
  ];
  return { held: [...new Set(held)], watch: [...new Set(watch)], symbols: [...new Set(symbols)] };
}

// ── Claude ──────────────────────────────────────────────────────────────────
const MODEL = process.env.NEWS_MODEL || "claude-haiku-5-5";
const USE_FALLBACKS = !/haiku/.test(MODEL); // Haiku 不支援 server-side fallback

const STORY = {
  type: "object",
  properties: {
    headline: { type: "string", description: "繁中標題，20 字內，要有具體數字或主體" },
    why: { type: "string", description: "繁中一句話：為什麼對市場/投資人重要，40 字內，不要重複標題" },
    tickers: { type: "array", items: { type: "string" }, description: "這則直接影響的『持股或觀察名單』代號；沒有就空陣列" },
    refs: { type: "array", items: { type: "integer" }, description: "對應的新聞編號 [n]，最相關的放第一個" },
  },
  required: ["headline", "why", "tickers", "refs"],
  additionalProperties: false,
};
const SECTION_NAMES = ["🌎 市場與總經", "💻 科技與 AI", "🌏 台股與亞洲"];
const SCHEMA = {
  type: "object",
  properties: {
    overview: { type: "array", items: { type: "string" }, description: "今天最重要的 3 件事，每點一句繁中、20 字內" },
    sections: {
      type: "array",
      description: `固定三個區塊，依序：${SECTION_NAMES.join("、")}`,
      items: {
        type: "object",
        properties: { name: { type: "string", enum: SECTION_NAMES }, stories: { type: "array", items: STORY } },
        required: ["name", "stories"],
        additionalProperties: false,
      },
    },
  },
  required: ["overview", "sections"],
  additionalProperties: false,
};

const SYSTEM = `你是幫個人投資人寫晨間簡報的財經編輯。使用者會給你過去 24 小時多個來源的新聞標題與摘要 (每則有編號 [n])，請挑出真正重大的，寫成繁體中文早報。
挑選標準：
- 會影響股價或產業的事優先：總經數據、央行、財報與財測、大型併購、監管與出口管制、AI / 半導體供應鏈、重大產品發表、地緣政治。
- 同一件事多個來源報導 = 一則，refs 列出所有相關編號；多來源報導也代表比較重要。
- 跳過：生活消費、八卦、單純評測與教學、促銷、意見文章，以及不影響市場的小新聞。
- 每區最多 5 則，依重要性排序；沒有夠重要的就少放，不要湊數。
- 使用者的持股與觀察名單附在最後：直接相關的新聞要優先收錄，並在 tickers 標出代號 (只能用清單裡的代號)。
- 只根據提供的內容寫，不要補充新聞裡沒有的數字，不給投資建議。`;

async function summarize(items, mine) {
  const Anthropic = require("@anthropic-ai/sdk").default;
  // 11/25 早上一次請求卡住 (SDK 預設 10 分鐘逾時 × 重試) 拖了 26 分鐘還是失敗；
  // Haiku 正常 20–30 秒就回來，所以 2 分鐘逾時、多重試幾次
  const client = new Anthropic({ timeout: 120_000, maxRetries: 4 });
  const list = items.map((it, i) => `[${i}] (${it.source}) ${it.title}${it.summary ? ` — ${it.summary.slice(0, 220)}` : ""}`).join("\n");
  const user = `## 新聞 (共 ${items.length} 則)\n${list}\n\n## 持股\n${mine.held.join(", ") || "(無)"}\n\n## 觀察名單\n${mine.watch.join(", ") || "(無)"}`;
  const req = {
    model: MODEL,
    max_tokens: 16000,
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: user }],
  };
  const res = USE_FALLBACKS
    ? await client.beta.messages.create({ ...req, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
    : await client.messages.create(req);
  if (res.stop_reason === "refusal") throw new Error(`Claude 拒答 (${res.stop_details?.category ?? "unknown"})`);
  if (res.stop_reason === "max_tokens") throw new Error("輸出被 max_tokens 截斷");
  log(`Claude ${res.model}: in ${res.usage.input_tokens} / out ${res.usage.output_tokens} tokens`);
  const out = JSON.parse(res.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  // 依固定順序排區塊 (schema 擋不住順序)
  out.sections = SECTION_NAMES.map((n) => out.sections.find((s) => s.name === n)).filter(Boolean);
  return out;
}

// ── Telegram ────────────────────────────────────────────────────────────────
async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("沒有 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID");
  for (const part of N.splitMessage(text, 4000)) {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: part, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json();
    if (!j.ok) throw new Error(`Telegram: ${j.description}`);
  }
}

function dateLabel(d = new Date()) {
  const wd = "日一二三四五六"[d.getDay()];
  return `${d.getMonth() + 1}/${d.getDate()} (${wd})`;
}

function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 面板讀的檔；寫失敗不影響推播
function savePage(day, failed) {
  try {
    let prev = null;
    try { prev = JSON.parse(fs.readFileSync(PAGE_FILE, "utf8")); } catch {}
    const out = N.mergeArchive(prev, { ...day, failedSources: failed.map((f) => f.split(":")[0]) });
    fs.writeFileSync(PAGE_FILE + ".tmp", JSON.stringify(out));
    fs.renameSync(PAGE_FILE + ".tmp", PAGE_FILE);
    log(`已寫入 ${path.relative(ROOT, PAGE_FILE)} (${out.days.length} 天)`);
  } catch (e) {
    log("寫面板檔失敗", e.message);
  }
}

// 早報最上面放「逾期 + 今天到期」的待辦 (server /api/todos，順便同步自動待辦)。server 沒開就略過
async function todoReminder() {
  try {
    const r = await fetch("http://127.0.0.1:3456/api/todos", { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    return require("../lib/todos").reminderText(j, j.today);
  } catch (e) {
    log("待辦提醒略過", e.message);
    return "";
  }
}

// 早報第一行：今天天氣 (server /api/weather)；server 沒開就略過
async function weatherLine() {
  try {
    const j = await (await fetch("http://127.0.0.1:3456/api/weather", { signal: AbortSignal.timeout(30000) })).json();
    return j.status === "ok" ? N.esc(j.line) : "";
  } catch (e) {
    log("天氣略過", e.message);
    return "";
  }
}

// 早報最上面放今天的行程 (server /api/calendar，Google 日曆 iCal 私密網址)。沒設定或 server 沒開就略過
async function agendaToday() {
  try {
    const r = await fetch("http://127.0.0.1:3456/api/calendar?days=1", { signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    for (const c of j.calendars || []) if (c.configured && !c.ok) log(`行事曆「${c.name}」抓取失敗`, c.error);
    const C = require("../lib/calendar");
    return C.agendaText((j.events || []).filter((e) => e.day === j.today), { tz: j.tz });
  } catch (e) {
    log("行程略過", e.message);
    return "";
  }
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  loadEnv();
  require("../lib/keychain").fillEnv(["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY"]); // 鑰匙圈優先於 .env
  const results = await Promise.allSettled(FEEDS.map((f) => fetchSource(f)));
  const all = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") all.push(...r.value);
    else failed.push(`${FEEDS[i].source}: ${r.reason?.message || r.reason}`);
  });
  for (const f of failed) log("來源失敗", f);

  const items = N.selectRecent(all, Date.now() - HOURS * 3600e3, { perSource: 30 });
  log(`抓到 ${all.length} 則，近 ${HOURS}h 去重後 ${items.length} 則`);
  if (items.length < 5) throw new Error(`近 ${HOURS}h 只抓到 ${items.length} 則新聞 (失敗來源：${failed.length})`);

  const mine = myTickers();
  const digest = N.filterTickers(await summarize(items, mine), mine.symbols);
  let text = N.formatDigest(digest, items, dateLabel());
  if (failed.length) text += `\n\n<i>⚠️ ${failed.length} 個來源今天抓不到：${N.esc(failed.map((f) => f.split(":")[0]).join("、"))}</i>`;

  // 行程和待辦只在本機排版，不會送給 Claude
  const todo = await todoReminder();
  if (todo) text = `${todo}\n\n${text}`;
  const agenda = await agendaToday();
  if (agenda) text = `${agenda}\n\n${text}`;
  const wx = await weatherLine();
  if (wx) text = `${wx}\n\n${text}`;

  if (DRY_RUN) return console.log(text);
  savePage(N.toPageDay(digest, items, { date: localDate(), generatedAt: new Date().toISOString() }), failed);
  if (NO_PUSH) return log("已更新面板 (不推送)");
  await sendTelegram(text);
  log("已推送");
}

function alreadyDone() {
  if (!CATCH_UP) return false;
  let days = [];
  try { days = JSON.parse(fs.readFileSync(PAGE_FILE, "utf8")).days; } catch {}
  return !N.needsRun(days, localDate(), new Date().getHours());
}

(alreadyDone() ? Promise.resolve() : main()).catch(async (e) => {
  log("失敗", e.stack || e);
  if (!DRY_RUN && !NO_PUSH) {
    try { await sendTelegram(`<b>📰 今日早報失敗</b>\n${N.esc(e.message)}`); } catch {}
  }
  process.exit(1);
});
