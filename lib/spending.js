/*
  家庭支出 — 信用卡明細解析、去重、分類、每月彙總 (純函式，不碰 I/O)
  ====================================================================
  台灣的銀行沒有開放個人交易明細 API，所以來源是「網銀下載的信用卡明細 CSV」：
  每月從玉山 / 台新網銀下載，丟到儀表板「💳 支出」頁匯入。

  • 編碼：網銀常給 Big5，也可能是 UTF-8 (含 BOM)；decode 自動判斷。
  • 表頭：每家銀行欄名不同，而且表頭上面常有幾行帳單抬頭 → findHeader 掃描每一列，
    同時找得到「日期 / 說明 / 金額」三欄的那列才是表頭。金額欄優先取新臺幣，不取外幣。
  • 去重：id = 來源 + 日期 + 說明 + 金額 + 同檔內第幾次出現 → 重複匯入同一份檔不會加倍，
    但同一天同店刷兩次一樣金額仍是兩筆。
  • 月份：一般消費算消費日那個月；分期付款算入帳那個月 (每期各算各的月)。
  • 分類：規則表 rules = { 品牌前綴: {category, by: "user"|"llm"} }，用最長前綴比對，
    所以「全聯福利中心」一條規則吃得到所有分店。使用者改過的 (by:"user") LLM 不能蓋；
    單筆交易可再用 override 例外處理。
*/

const crypto = require("crypto");

// 旅遊：讓餐飲 / 日用品只反映日常開銷，出門玩的錢整筆算「旅遊」(手續費一起)。
//   • 出國：住日本 → 日圓、臺幣是日常；其他幣別「前後 3 天內同幣別 ≥ 3 筆」才算出國
//     (旅行會連續刷很多筆；一次性的網路購買只有一筆，照店家分類)。
//     美元不自動判斷：網路服務多半收美元，容易湊滿 3 筆 → 去美國玩請標旅行期間。
//   • 國內旅行：幣別看不出來 → 使用者在面板標旅行期間 (trips)，期間內的消費算旅遊。
//   固定帳單 / 網路訂閱就算剛好在旅行期間扣款也不算 (美元計價的網路服務也靠這條排除)。
const HOME_CURRENCIES = ["JPY", "TWD", "USD"]; // 這些幣別不自動當出國
const NOT_TRIP = ["訂閱", "帳單繳費", "保險"];
const TRIP_WINDOW_DAYS = 3;
const TRIP_MIN_TXS = 3;

// 每筆外幣消費：前後 TRIP_WINDOW_DAYS 天內同幣別 (不含手續費) 有幾筆
function foreignClusters(txs) {
  const byCcy = new Map();
  for (const t of txs) {
    if (t.kind !== "spend" || t.feeOf || !t.txnCurrency || HOME_CURRENCIES.includes(t.txnCurrency)) continue;
    if (!byCcy.has(t.txnCurrency)) byCcy.set(t.txnCurrency, []);
    byCcy.get(t.txnCurrency).push(Date.parse(t.date));
  }
  const win = TRIP_WINDOW_DAYS * 86400000;
  return (t) => {
    const ds = byCcy.get(t.txnCurrency) || [];
    const d = Date.parse(t.date);
    return ds.filter((x) => Math.abs(x - d) <= win).length;
  };
}

const CATEGORIES = [
  "餐飲", "日用品", "交通", "居家", "3C家電", "服飾美容", "醫療保健", "娛樂",
  "旅遊", "訂閱", "教育", "保險", "帳單繳費", "孝親禮金", "禮物", "現金提領", "其他",
];
// 「禮物」要看買給誰，只看店名猜不出來 → 只給使用者手動指定，不讓 Haiku 用
// 「現金提領」= 嘉信金融卡 ATM 提款，程式自動歸類 (提出來的現金花掉時不用再手動記，免得算兩次)
const USER_ONLY = ["禮物", "現金提領"];
const CASH_CATEGORY = "現金提領";
const LLM_CATEGORIES = CATEGORIES.filter((c) => !USER_ONLY.includes(c));

// ── 編碼 / CSV ──────────────────────────────────────────────────────────────
function decode(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("big5").decode(buf);
  }
}

function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ── 欄位值 ──────────────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, "0");
function ymd(y, m, d) {
  y = +y; m = +m; d = +d;
  if (y < 1000) y += 1911; // 民國
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
function parseDate(s) {
  s = String(s || "").trim();
  let m = s.match(/^(\d{2,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (m) return ymd(m[1], m[2], m[3]);
  m = s.match(/^(\d{3,4})(\d{2})(\d{2})$/);
  if (m) return ymd(m[1], m[2], m[3]);
  return null;
}

function parseAmount(s) {
  let t = String(s == null ? "" : s).replace(/NT\$|\$|元|,|\s/gi, "");
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return neg ? -v : v;
}

// ── 表頭辨識 ────────────────────────────────────────────────────────────────
const H = (c) => String(c || "").replace(/\s/g, "");
const isPost = (c) => /(入帳|記帳|結帳|帳單)(日期|日)/.test(c);
function findHeader(rows) {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const cells = rows[r].map(H);
    const idx = (pred) => cells.findIndex(pred);
    const date = idx((c) => /^(消費|交易)(日期|日)$/.test(c)) >= 0
      ? idx((c) => /^(消費|交易)(日期|日)$/.test(c))
      : idx((c) => /(日期|日)$/.test(c) && !isPost(c));
    const post = idx(isPost);
    const desc = idx((c, i) => i !== date && /(說明|明細|摘要|商店|特店|名稱|內容)/.test(c));
    let amount = idx((c) => /[臺台]幣.*金額|金額.*[臺台]幣/.test(c));
    if (amount < 0) amount = idx((c) => /金額/.test(c) && !/外幣|原幣|折抵|回饋/.test(c));
    const card = idx((c) => /卡號/.test(c));
    if (date >= 0 && desc >= 0 && amount >= 0) return { row: r, date, post, desc, amount, card };
  }
  return null;
}

// ── 明細 → 交易 ─────────────────────────────────────────────────────────────
const INSTALLMENT_RE = /分期|第\s*\d+\s*\/\s*\d+\s*期/;
const PAYMENT_RE = /繳款|扣繳|感謝您|PAYMENT|自動轉帳/i;

function parseStatement(text, { source }) {
  const rows = parseCSV(text);
  const h = findHeader(rows);
  if (!h) throw new Error("找不到表頭 (需要日期、說明、金額三欄)，請確認是信用卡明細 CSV");
  const out = [];
  for (const cells of rows.slice(h.row + 1)) {
    const date = parseDate(cells[h.date]);
    const amount = parseAmount(cells[h.amount]);
    const desc = String(cells[h.desc] || "").trim().replace(/\s+/g, " ");
    if (!date || amount == null || !desc) continue;
    out.push({
      date,
      postDate: h.post >= 0 ? parseDate(cells[h.post]) : null,
      desc,
      amount,
      card: h.card >= 0 ? String(cells[h.card] || "").trim().slice(-4) : "",
    });
  }
  return finalize(out, { source });
}

// 帳單列 (CSV 或 PDF 解析出來的) → 交易：補 id、月份、種類、分期、手續費歸屬
// row: {date, postDate, desc, amount(臺幣), card, origCurrency?, origAmount?, fxRate?, fee?, kind?}
function finalize(rows, { source }) {
  const seen = new Map();
  const out = [];
  let lastSpend = null;
  for (const r of rows) {
    const installment = INSTALLMENT_RE.test(r.desc);
    const kind = r.kind || (r.amount < 0 && PAYMENT_RE.test(r.desc) ? "payment" : "spend");
    // id 用原幣金額：同一份帳單重匯時匯率可能不同，臺幣金額會變，但原幣不會
    const base = [source, r.date, r.desc, r.origAmount != null ? r.origAmount : r.amount].join("|");
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const tx = {
      id: crypto.createHash("sha1").update(base + "|" + n).digest("hex").slice(0, 16),
      source,
      date: r.date,
      postDate: r.postDate || null,
      month: (installment && r.postDate ? r.postDate : r.date).slice(0, 7),
      desc: r.desc,
      amount: r.amount,
      card: r.card || "",
      kind,
      installment,
    };
    if (r.origCurrency && r.origCurrency !== "TWD") {
      Object.assign(tx, { origCurrency: r.origCurrency, origAmount: r.origAmount });
      if (r.fxRate) tx.fxRate = r.fxRate;
    }
    if (r.txnCurrency) tx.txnCurrency = r.txnCurrency;
    if (r.method) tx.method = r.method;
    if (r.fee && lastSpend) tx.feeOf = lastSpend.id;
    if (kind === "spend" && !r.fee) lastSpend = tx;
    out.push(tx);
  }
  return out;
}

// 新資料併入舊清單；舊的保留 (含使用者的 override / excluded)
function mergeTransactions(existing, incoming) {
  const ids = new Set(existing.map((t) => t.id));
  const fresh = incoming.filter((t) => !ids.has(t.id) && ids.add(t.id));
  const list = [...existing, ...fresh].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return { list, added: fresh.length };
}

// ── 嘉信 (Charles Schwab) 證券帳戶的金融卡 ────────────────────────────────────
// Schwab Trader API 的 transactions：CASH_DISBURSEMENT = 金融卡刷卡 / ATM 提款 (說明 ATM 開頭)；
// JOURNAL「ATM REBATE」= 嘉信退還的 ATM 手續費 (算 rebate)。股票買賣、股息、帳戶內轉帳都不是支出。
// 金額是美元：fx(ccy, date) 給當天 1 美元 = ? 臺幣；支出記正數 (跟信用卡帳單一樣)。
function schwabRows(items, { fx }) {
  const rows = [];
  for (const it of items || []) {
    const desc = String(it.description || "").trim().replace(/\s+/g, " ");
    const usd = Number(it.netAmount);
    const date = String(it.tradeDate || it.time || "").slice(0, 10);
    if (!desc || !Number.isFinite(usd) || !usd || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const spend = it.type === "CASH_DISBURSEMENT" && usd < 0;
    const rebate = it.type === "JOURNAL" && /ATM REBATE/i.test(desc);
    if (!spend && !rebate) continue;
    const rate = fx("USD", date);
    if (!(rate > 0)) throw new Error(`沒有 USD ${date} 的匯率，無法換算臺幣`);
    const row = {
      date, postDate: null, desc, amount: Math.round(-usd * rate), card: "",
      origCurrency: "USD", origAmount: Math.abs(usd), fxRate: rate, txnCurrency: "USD",
    };
    if (rebate) row.kind = "rebate";
    else if (/^ATM/i.test(desc)) row.method = "atm";
    rows.push(row);
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

// 嘉信網站「History → Export」CSV → 跟 API 一樣的 {type, tradeDate, description, netAmount}，再交給 schwabRows。
// 日期取入帳日 ("10/27/2026 as of 10/25/2026" 取 10/27)，跟 API 的 tradeDate 一樣 → 同一筆 id 相同、不會重複。
const SCHWAB_CSV_TYPE = {
  "ATM Withdrawal": "CASH_DISBURSEMENT",
  "Visa Purchase": "CASH_DISBURSEMENT",
  "Debit Card Purchase": "CASH_DISBURSEMENT",
  "Schwab ATM Rebate": "JOURNAL",
};
function schwabCsvItems(text) {
  const rows = parseCSV(text);
  const head = (rows[0] || []).map((c) => String(c).replace(/^\uFEFF/, "").trim());
  const col = (n) => head.indexOf(n);
  const [d, a, desc, amt] = ["Date", "Action", "Description", "Amount"].map(col);
  if (d < 0 || a < 0 || desc < 0 || amt < 0) throw new Error("不像嘉信匯出的交易紀錄 CSV (要有 Date / Action / Description / Amount 欄)");
  const out = [];
  for (const r of rows.slice(1)) {
    const type = SCHWAB_CSV_TYPE[String(r[a] || "").trim()];
    const m = String(r[d] || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    const usd = parseAmount(r[amt]);
    if (!type || !m || usd == null) continue;
    out.push({ type, tradeDate: ymd(m[3], m[1], m[2]), description: String(r[desc] || "").trim(), netAmount: usd });
  }
  return out;
}

// ── 商店名稱 / 規則 ─────────────────────────────────────────────────────────
function merchantKey(desc) {
  return String(desc || "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(/(\s)\S+\.(COM|NET|ORG|TW|IO|CO)\S*/g, "$1") // 店名後面的網址 (HELP.UBER.COM)；開頭的 NETFLIX.COM 本身就是店名
    .replace(/第\s*\d+\s*\/\s*\d+\s*期/g, " ")
    .replace(/退貨|退款|取消/g, " ")
    .replace(/\d{4,}/g, " ") // 電話、流水號
    .replace(/\s\S+(門市|分店|店)\s*$/, " ")
    .replace(/\s+/g, "");
}

function findRule(rules, desc) {
  const k = merchantKey(desc);
  let best = null;
  for (const key of Object.keys(rules || {})) {
    if (key && k.startsWith(key) && (!best || key.length > best.length)) best = key;
  }
  return best ? { key: best, ...rules[best] } : null;
}

function checkCategory(c) {
  if (!CATEGORIES.includes(c)) throw new Error(`不認得的分類：${JSON.stringify(c)}`);
  return c;
}

function setRule(rules, merchant, category, by) {
  checkCategory(category);
  const key = merchantKey(merchant);
  if (!key) throw new Error("商店名稱是空的");
  if (by === "llm" && rules[key]?.by === "user") return rules;
  return { ...rules, [key]: { category, by } };
}

// LLM 回傳 [{desc, merchant, category}]；merchant 必須是 desc 的開頭 (避免它自己翻譯或改寫)
function rulesFromLLM(rules, items) {
  let next = rules;
  for (const it of items || []) {
    const full = merchantKey(it.desc);
    if (!full) continue;
    const brand = merchantKey(it.merchant);
    const key = brand && full.startsWith(brand) ? it.merchant : it.desc;
    const cat = LLM_CATEGORIES.includes(it.category) ? it.category : "其他";
    next = setRule(next, key, cat, "llm");
  }
  return next;
}

function applyRules(txs, rules, trips = []) {
  const unknown = new Map();
  const cluster = foreignClusters(txs);
  const resolve = (t, parent) => {
    if (t.kind !== "spend") return { ...t, category: null };
    if (t.method === "atm" && !parent) return { ...t, category: t.override || CASH_CATEGORY, trip: null, ruleKey: null };
    const rule = parent ? null : findRule(rules, t.desc);
    const base = parent ? parent.category : rule && rule.category;
    let trip = null;
    if (parent) trip = parent.trip;
    else if (!NOT_TRIP.includes(base)) {
      const period = trips.find((p) => t.date >= p.from && t.date <= p.to);
      if (period) trip = period.name;
      else if (t.txnCurrency && !HOME_CURRENCIES.includes(t.txnCurrency) && cluster(t) >= TRIP_MIN_TXS) trip = t.txnCurrency;
    }
    // 手續費直接用主消費「最後」的分類 (主消費被手動改過，旅行標記不能再蓋掉它)
    const category = t.override || (parent ? base : trip ? "旅遊" : base) || null;
    if (!parent && !rule && !t.override) {
      const k = merchantKey(t.desc);
      if (!unknown.has(k)) unknown.set(k, { key: k, desc: t.desc });
    }
    return { ...t, category, trip, ruleKey: rule ? rule.key : parent ? parent.ruleKey : null };
  };
  // 先算一般交易，再算手續費 (手續費跟著原消費；清單排序後原消費不一定在前面)
  const byId = new Map();
  for (const t of txs) if (!t.feeOf) byId.set(t.id, resolve(t));
  const list = txs.map((t) => byId.get(t.id) || resolve(t, byId.get(t.feeOf)));
  return { list, unknown: [...unknown.values()] };
}

// ── 旅行期間 ────────────────────────────────────────────────────────────────
function addTrip(trips, { name, from, to }) {
  name = String(name || "").trim().slice(0, 40);
  if (!name) throw new Error("旅行名稱必填");
  from = parseDate(from); to = parseDate(to);
  if (!from || !to || from > to) throw new Error("日期不對 (開始要早於或等於結束)");
  const id = crypto.createHash("sha1").update(`${name}|${from}|${to}|${Date.now()}`).digest("hex").slice(0, 10);
  return [...trips, { id, name, from, to }].sort((a, b) => b.from.localeCompare(a.from));
}
const removeTrip = (trips, id) => trips.filter((t) => t.id !== id);

// ── 彙總 ────────────────────────────────────────────────────────────────────
function summarize(list, month) {
  const rows = list.filter((t) => t.kind === "spend" && !t.excluded && t.month === month);
  const by = new Map();
  for (const t of rows) {
    const c = t.category || "未分類";
    const e = by.get(c) || { category: c, amount: 0, count: 0 };
    e.amount += t.amount;
    e.count += 1;
    by.set(c, e);
  }
  const byCategory = [...by.values()].sort((a, b) => b.amount - a.amount);
  return {
    month,
    total: byCategory.reduce((s, c) => s + c.amount, 0),
    rebates: list.filter((t) => t.kind === "rebate" && !t.excluded && t.month === month).reduce((s, t) => s + t.amount, 0),
    count: rows.length,
    byCategory,
  };
}

function months(list) {
  return [...new Set(list.map((t) => t.month))].sort().reverse();
}

// ── 手動記帳：現金 / 銀行轉帳 (信用卡帳單看不到的支出) ──────────────────────
// 分類直接用 override 定死，不走店家規則、也不會被 Haiku 改
const MANUAL_METHODS = ["cash", "transfer"];
const MANUAL_CURRENCIES = ["TWD", "JPY", "USD"];

function manualTx(input, { id, fxRate } = {}) {
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) throw new Error("日期格式要是 YYYY-MM-DD");
  const desc = String(input.desc || "").trim();
  if (!desc) throw new Error("請填說明");
  const amt = Number(input.amount);
  if (!Number.isFinite(amt) || amt === 0) throw new Error("金額要是非 0 的數字");
  const currency = input.currency || "TWD";
  if (!MANUAL_CURRENCIES.includes(currency)) throw new Error(`幣別只能是 ${MANUAL_CURRENCIES.join(" / ")}`);
  if (!CATEGORIES.includes(input.category)) throw new Error(`不認得的分類：${input.category}`);
  if (!MANUAL_METHODS.includes(input.method)) throw new Error("付款方式只能是現金 (cash) 或轉帳 (transfer)");
  const tx = {
    id, source: "manual", method: input.method, date, postDate: null, month: date.slice(0, 7),
    desc, amount: amt, card: "", kind: "spend", installment: false, override: input.category, txnCurrency: currency,
  };
  if (currency !== "TWD") {
    if (!(fxRate > 0)) throw new Error(`沒有 ${currency} ${date} 的匯率，無法換算臺幣`);
    Object.assign(tx, { amount: Math.round(amt * fxRate), origCurrency: currency, origAmount: amt, fxRate });
  }
  return tx;
}

const byDate = (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id);

function upsertManual(txs, tx) {
  const old = txs.find((t) => t.id === tx.id);
  if (old && old.source !== "manual") throw new Error("這筆是信用卡帳單的交易，不能用手動記帳改");
  return [...txs.filter((t) => t.id !== tx.id), tx].sort(byDate);
}

function removeManual(txs, id) {
  const t = txs.find((x) => x.id === id);
  if (!t) throw new Error("找不到這筆交易");
  if (t.source !== "manual") throw new Error("這筆是信用卡帳單的交易，不能刪 (可以勾「不計」)");
  return txs.filter((x) => x.id !== id);
}

module.exports = {
  manualTx, upsertManual, removeManual,
  CATEGORIES, LLM_CATEGORIES, decode, parseCSV, parseDate, parseAmount, findHeader, parseStatement,
  finalize, mergeTransactions, schwabRows, schwabCsvItems, merchantKey, addTrip, removeTrip, findRule, setRule, rulesFromLLM, applyRules,
  summarize, months,
};
