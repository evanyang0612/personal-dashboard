/*
  家庭支出 — 存檔 + Haiku 自動分類 (I/O 層；純邏輯在 lib/spending.js)
  ====================================================================
  資料放 data/spending/ (gitignored，含個人消費明細)：
    transactions.json  匯入過的所有交易 (含使用者的 override / excluded)
    rules.json         商店前綴 → 分類 (by: user | llm)

  LLM 只送「商店說明文字」給 Haiku，不送金額、日期、卡號。
  金鑰：鑰匙圈 stock-dashboard / ANTHROPIC_API_KEY → 環境變數；都沒有就跳過自動分類，
  交易留在「未分類」讓使用者手動選。server.js 維持零依賴，所以直接用 fetch 打 API。
*/

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const S = require("./spending");
const PDF = require("./statement-pdf");

const DIR = process.env.SPENDING_DIR || path.join(__dirname, "..", "data", "spending");
const TX_FILE = path.join(DIR, "transactions.json");
const RULES_FILE = path.join(DIR, "rules.json");
const TRIPS_FILE = path.join(DIR, "trips.json");
const MODEL = process.env.SPENDING_MODEL || "claude-haiku-5-5";

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e; // 壞檔不要默默當成空的，免得下次存檔把資料蓋掉
  }
}
function writeJson(file, obj) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1) + "\n");
  fs.renameSync(tmp, file);
}

const load = () => ({ txs: readJson(TX_FILE, []), rules: readJson(RULES_FILE, {}), trips: readJson(TRIPS_FILE, []) });
const saveTxs = (txs) => writeJson(TX_FILE, txs);
const saveRules = (rules) => writeJson(RULES_FILE, rules);
const saveTrips = (trips) => writeJson(TRIPS_FILE, trips);

let keyCache;
function apiKey() {
  if (keyCache === undefined) {
    keyCache = require("./keychain").getSecret("ANTHROPIC_API_KEY") || process.env.ANTHROPIC_API_KEY || null;
  }
  return keyCache;
}

const SYSTEM = `你幫台灣家庭記帳分類信用卡消費。每筆給你帳單上的「消費說明」原文，請回傳：
- merchant：品牌/商店名稱，必須是原文「開頭」的一段，原字照抄 (不要翻譯、不要改寫)，去掉分店、門市、地區、流水號。
  例：「全聯福利中心台北民生」→「全聯福利中心」；「UBER *EATS HELP.UBER.COM」→「UBER *EATS」；「7-ELEVEN 民生門市」→「7-ELEVEN」。
  同一品牌不同業務要分開 (UBER *EATS 是外送、UBER *TRIP 是交通)。
- category：只能用這些分類之一：${S.LLM_CATEGORIES.join("、")}。
  超商、量販、藥妝 → 日用品；外送、餐廳、咖啡 → 餐飲；加油、停車、高鐵、計程車、ETC → 交通；
  Netflix/Spotify/iCloud/ChatGPT 等月費 → 訂閱；電費、水費、瓦斯、電信、管理費 → 帳單繳費；保費 → 保險。
  真的判斷不出來才用「其他」。`;

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          desc: { type: "string" },
          merchant: { type: "string" },
          category: { type: "string", enum: S.LLM_CATEGORIES },
        },
        required: ["desc", "merchant", "category"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

async function classify(descs, { key = apiKey(), fetchImpl = fetch } = {}) {
  if (!key || !descs.length) return [];
  const out = [];
  for (let i = 0; i < descs.length; i += 80) {
    const batch = descs.slice(i, i + 80);
    const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8000,
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: "user", content: batch.map((d, n) => `${n + 1}. ${d}`).join("\n") }],
      }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`Claude API ${res.status}: ${body?.error?.message || "unknown"}`);
    if (body.stop_reason !== "end_turn") throw new Error(`Claude 回應中斷 (${body.stop_reason})`);
    const text = body.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    out.push(...JSON.parse(text).items);
  }
  return out;
}

// 把還沒分類的商店丟給 Haiku，結果寫進規則表。失敗不擋匯入，只回報錯誤。
async function autoClassify(state) {
  const { unknown } = S.applyRules(state.txs, state.rules);
  if (!unknown.length) return { rules: state.rules, classified: 0, error: null };
  try {
    const items = await classify(unknown.map((u) => u.desc));
    const rules = S.rulesFromLLM(state.rules, items);
    saveRules(rules);
    return { rules, classified: items.length, error: null };
  } catch (e) {
    return { rules: state.rules, classified: 0, error: e.message };
  }
}

// ── PDF 帳單 ────────────────────────────────────────────────────────────────
// 帳單 PDF 有的要開檔密碼 (台新)、有的只有權限密碼 (玉山網頁下載的)：先試不帶密碼，
// 再依序試鑰匙圈裡的 TAISHIN_PDF_PASSWORD / ESUN_PDF_PASSWORD。密碼不寫進 log。
const PDFTOTEXT = process.env.PDFTOTEXT || "/opt/homebrew/bin/pdftotext";
const PDF_PASSWORDS = ["TAISHIN_PDF_PASSWORD", "ESUN_PDF_PASSWORD"];

function pdfText(file) {
  const run = (pw) => execFileSync(PDFTOTEXT, ["-layout", ...(pw ? ["-upw", pw] : []), file, "-"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000, maxBuffer: 20 * 1024 * 1024 });
  try { return run(null); } catch { /* 需要密碼 */ }
  const kc = require("./keychain");
  for (const name of PDF_PASSWORDS) {
    const pw = kc.getSecret(name);
    if (!pw) continue;
    try { return run(pw); } catch { /* 下一個 */ }
  }
  throw new Error(`打不開 ${path.basename(file)}：密碼不對或不是 PDF (鑰匙圈 ${PDF_PASSWORDS.join(" / ")})`);
}

// Yahoo 日線收盤：1 外幣 = ? 臺幣。回傳 (ccy, isoDate) → 當天或之前最近一個交易日的收盤
async function fxTable(needs, { fetchImpl = fetch } = {}) {
  const table = {};
  for (const ccy of [...new Set(needs.map((n) => n.currency))]) {
    const dates = needs.filter((n) => n.currency === ccy).map((n) => n.date).sort();
    const p1 = Math.floor(Date.parse(dates[0]) / 1000) - 10 * 86400;
    const p2 = Math.floor(Date.parse(dates[dates.length - 1]) / 1000) + 2 * 86400;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ccy}TWD=X?period1=${p1}&period2=${p2}&interval=1d`;
    const r = await fetchImpl(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    if (!res) throw new Error(`抓不到 ${ccy}TWD 匯率`);
    const closes = res.indicators.quote[0].close;
    table[ccy] = res.timestamp
      .map((t, i) => [new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10), closes[i]])
      .filter(([, c]) => c > 0);
  }
  return (ccy, date) => {
    const rows = table[ccy] || [];
    let best = null;
    for (const [d, c] of rows) if (d <= date) best = c;
    return best;
  };
}

// PDF 文字 → 交易 (自動認銀行)
async function parsePdfText(text) {
  const bank = PDF.detectBank(text);
  if (bank === "taishin") return { bank, txs: S.finalize(PDF.parseTaishin(text), { source: bank }) };
  if (bank === "esun") {
    const needs = PDF.fxNeeds(text);
    const fx = needs.length ? await fxTable(needs) : () => null;
    return { bank, txs: S.finalize(PDF.parseEsun(text, { fx }), { source: bank }) };
  }
  throw new Error("認不出是哪家銀行的帳單 (目前支援玉山、台新)");
}

// 匯入一批交易：合併、存檔、新商店丟 Haiku
async function importTxs(state, txs) {
  const merged = S.mergeTransactions(state.txs, txs);
  state.txs = merged.list;
  saveTxs(state.txs);
  const llm = await autoClassify(state);
  state.rules = llm.rules;
  return { parsed: txs.length, added: merged.added, classified: llm.classified, llmError: llm.error };
}

async function importPdfFile(file, state = load()) {
  const { bank, txs } = await parsePdfText(pdfText(file));
  return { bank, state, ...(await importTxs(state, txs)) };
}

// 嘉信金融卡 (ATM 提款 + 刷卡)：Schwab API 的交易 → 換臺幣 → 匯入
async function importSchwab(items, state = load()) {
  const needs = (items || []).map((t) => ({ currency: "USD", date: String(t.tradeDate || t.time || "").slice(0, 10) }))
    .filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n.date));
  const fx = needs.length ? await fxTable(needs) : () => null;
  const txs = S.finalize(S.schwabRows(items, { fx }), { source: "schwab" });
  return { state, ...(await importTxs(state, txs)) };
}

// 前端要的整包：套好分類的交易、各月彙總
function view(state, extra = {}) {
  const { list, unknown } = S.applyRules(state.txs, state.rules, state.trips || []);
  const months = S.months(list);
  return {
    status: "ok",
    categories: S.CATEGORIES,
    months,
    summaries: Object.fromEntries(months.map((m) => [m, S.summarize(list, m)])),
    list,
    trips: state.trips || [],
    unknown: unknown.length,
    llm: Boolean(apiKey()),
    ...extra,
  };
}

// 手動記帳 (現金 / 轉帳)：新增或用 id 修改；日圓、美元依當天匯率換臺幣
async function saveManual(state, input) {
  const id = input.id || "m-" + require("crypto").randomBytes(6).toString("hex");
  const currency = input.currency || "TWD";
  let fxRate;
  if (currency !== "TWD") fxRate = (await fxTable([{ currency, date: String(input.date) }]))(currency, String(input.date));
  const txs = S.upsertManual(state.txs, S.manualTx({ ...input, currency }, { id, fxRate }));
  saveTxs(txs);
  return { ...state, txs };
}

function removeManual(state, id) {
  const txs = S.removeManual(state.txs, id);
  saveTxs(txs);
  return { ...state, txs };
}

module.exports = {
  saveManual, removeManual,
  load, saveTxs, saveRules, saveTrips, classify, autoClassify, view, DIR,
  pdfText, fxTable, parsePdfText, importTxs, importPdfFile, importSchwab,
};
