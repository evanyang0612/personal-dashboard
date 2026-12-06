/*
  信用卡電子帳單 PDF → 交易列 (純函式；輸入是 `pdftotext -layout` 的文字)
  ======================================================================
  Gmail 收到的帳單是 PDF。I/O 層 (lib/spending-store.js) 負責解密 / 轉文字 / 抓匯率，
  這裡只認版面。輸出的列交給 lib/spending.js 的 finalize 補上 id、月份、分類用欄位。

  台新：日期是完整民國年 (115/11/11)；「新臺幣金額」欄已是臺幣，後面可能接外幣折算資訊。
  玉山：日期只有 月/日 → 用帳單標題「這是您 2026年10月 信用卡帳單」推年份；
        雙幣卡 (熊本熊卡) 國外消費以日圓入帳 → 取「繳款幣別」那組金額，再用匯率換臺幣。
        帳單分「臺幣」和「日圓」兩段，各有繳款列與合計列 (沒有日期開頭的列一律跳過)。
  兩家都會在每筆國外消費後面接一筆「國外交易服務費」→ 標 fee:true，分類跟著前一筆走。
*/

const FEE_RE = /^國外交易服務費/;
const num = (s) => Number(String(s).replace(/,/g, ""));
const pad = (n) => String(n).padStart(2, "0");

function detectBank(text) {
  // 存款「綜合對帳單」也會寄到 Gmail (防詐騙說明裡還會出現「信用卡卡號」) → 不是信用卡帳單
  if (/綜合對帳單/.test(text)) return null;
  if (/台新銀行|Richart/.test(text)) return "taishin";
  // 玉山只認帳單抬頭：同一封信常附約定條款 / 會員權益 PDF，裡面也有「玉山」
  if (/這是您\s*\d{3,4}年\d{1,2}月\s*信用卡帳單/.test(text)) return "esun";
  return null;
}

// ── 台新 ────────────────────────────────────────────────────────────────────
// 金額後面：外幣消費接「折算日 國別 幣別 外幣金額」；舊版帳單的國內消費只接「國別」(TW)
const TS_ROW = /^\s*(\d{3})\/(\d{2})\/(\d{2})\s+(\d{3})\/(\d{2})\/(\d{2})\s+(.*?)\s+(-?[\d,]+)(?:\s+\d{4}\s+[A-Z]{2}\s+([A-Z]{3})\s+(-?[\d,.]+)|\s+[A-Z]{2})?\s*$/;
const TS_DATED = /^\s*\d{3}\/\d{2}\/\d{2}\s/;
const roc = (y, m, d) => `${+y + 1911}-${m}-${d}`;

function parseTaishin(text) {
  const out = [];
  let card = "";
  const lines = text.split("\n");
  // 說明太長時 pdftotext 會把它拆到日期列的上一行和下一行 (日期列本身說明空白)
  const wrapped = (i) => [lines[i - 1], lines[i + 1]]
    .map((l) => (l && !TS_DATED.test(l) && !/卡號末四碼|消費明細/.test(l) ? l.trim() : ""))
    .join("");
  lines.forEach((line, i) => {
    const c = line.match(/卡號末四碼[:：]\s*(\d{4})/);
    if (c) { card = c[1]; return; }
    const m = line.match(TS_ROW);
    if (!m) return;
    const desc = (m[7].trim() || wrapped(i)).replace(/\s{2,}/g, " ");
    const amount = num(m[8]);
    out.push({
      date: roc(m[1], m[2], m[3]),
      postDate: roc(m[4], m[5], m[6]),
      desc,
      amount,
      card,
      origCurrency: m[9] || "TWD",
      origAmount: m[9] ? num(m[10]) : amount,
      txnCurrency: m[9] || "TWD",
      ...(FEE_RE.test(desc) ? { fee: true } : {}),
      ...(/繳款|扣繳/.test(desc) && amount < 0 ? { kind: "payment" } : {}),
    });
  });
  return out;
}

// ── 玉山 ────────────────────────────────────────────────────────────────────
const ES_ROW = /^\s*(\d{2})\/(\d{2})\s+(?:(\d{2})\/(\d{2})\s+)?(.+?)\s+([A-Z]{3})\s+(-?[\d,]+(?:\.\d+)?)(?:\s+([A-Z]{3})\s+(-?[\d,]+(?:\.\d+)?))?(?:\s+[A-Z])?\s*$/;

// 帳單月份 Y/M 的交易不會晚於下個月底；取不超過那天的最近年份
function yearResolver(text) {
  const m = text.match(/這是您\s*(\d{3,4})年(\d{1,2})月/);
  if (!m) throw new Error("玉山帳單：找不到帳單年月 (這是您 YYYY年MM月 信用卡帳單)");
  const Y = +m[1] < 1911 ? +m[1] + 1911 : +m[1], M = +m[2]; // Gmail 寄的版本是民國年
  const limit = new Date(Date.UTC(Y, M + 1, 0)); // 下個月最後一天
  return (mm, dd) => {
    for (const y of [Y + 1, Y, Y - 1]) {
      if (new Date(Date.UTC(y, +mm - 1, +dd)) <= limit) return `${y}-${mm}-${dd}`;
    }
    return null;
  };
}

function rawEsun(text) {
  const ymd = yearResolver(text);
  const out = [];
  let card = "";
  for (const line of text.split("\n")) {
    const c = line.match(/卡號：[\dX-]*?(\d{4})（/);
    if (c) { card = c[1]; continue; }
    const m = line.match(ES_ROW);
    if (!m) continue;
    const segs = m[5].trim().split(/\s{2,}/);
    const desc = segs[0];
    if (/合計|應繳|未繳/.test(desc)) continue;
    const [currency, amt] = m[8] ? [m[8], m[9]] : [m[6], m[7]]; // 有兩組時取「繳款幣別」那組
    const date = ymd(m[1], m[2]);
    out.push({
      date,
      postDate: m[3] ? ymd(m[3], m[4]) : date,
      desc,
      card,
      origCurrency: currency,
      origAmount: num(amt),
      txnCurrency: m[6], // 刷卡當下的幣別 (美元網站以日圓入帳時這裡是 USD)
      ...(FEE_RE.test(desc) ? { fee: true } : {}),
      ...(/繳款/.test(desc) && num(amt) < 0 ? { kind: "payment" } : {}),
      ...(/回饋/.test(desc) && num(amt) < 0 ? { kind: "rebate" } : {}),
    });
  }
  return out;
}

function fxNeeds(text) {
  const seen = new Set();
  return rawEsun(text)
    .filter((r) => r.origCurrency !== "TWD")
    .map((r) => ({ currency: r.origCurrency, date: r.postDate }))
    .filter((n) => !seen.has(n.currency + n.date) && seen.add(n.currency + n.date));
}

// fx(currency, isoDate) → 1 單位外幣 = 多少臺幣
function parseEsun(text, { fx }) {
  return rawEsun(text).map((r) => {
    if (r.origCurrency === "TWD") return { ...r, amount: r.origAmount };
    const rate = fx(r.origCurrency, r.postDate);
    if (!(rate > 0)) throw new Error(`沒有 ${r.origCurrency} ${r.postDate} 的匯率，無法換算臺幣`);
    return { ...r, amount: Math.round(r.origAmount * rate), fxRate: rate };
  });
}

module.exports = { detectBank, parseTaishin, parseEsun, fxNeeds, pad };
