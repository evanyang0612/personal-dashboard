/*
  長線 / 短線分帳 — 每檔持股屬於哪一本帳
  ======================================
  來源是 metadata.json 的 `trade` 欄位："swing" = 短線 (右側、嚴格停損)，
  其他一律 "long" = 長線 (左側、Weinstein 位階)。
  server.js 產生 PORTFOLIO 時把它掛到每筆持股上 (前端據此分帳)，停損判定也用同一份，
  避免畫面分帳和停損通知對「這檔是不是短線」各說各話。
*/

const TRADES = ["swing", "long"];

function tradeOf(meta, ticker) {
  const m = meta || {};
  const t = (m.tickers || {})[ticker] || {};
  const v = t.trade || (m.defaults || {}).trade;
  return TRADES.includes(v) ? v : "long";
}

// 面板上切換長短線 → 回傳改好的 metadata (不改動傳入物件)。
// 只動 trade 一個欄位；設回 long 時直接拿掉欄位 (沒標 = 長線)，讓 metadata 保持精簡。
// 沒分類過的 ticker 不收：建一個只有 trade 的條目會讓 server 以為它已分類，
// UI 上「未分類」的提醒就不見了。
function setTrade(meta, ticker, trade) {
  if (!TRADES.includes(trade)) throw new Error(`trade 必須是 ${TRADES.join(" / ")}，收到 ${JSON.stringify(trade)}`);
  const tickers = (meta && meta.tickers) || {};
  if (!Object.prototype.hasOwnProperty.call(tickers, ticker)) {
    throw new Error(`${ticker} 在 metadata.json 裡未分類，請先補 group / posType`);
  }
  const entry = { ...tickers[ticker] };
  const fallback = tradeOf({ defaults: (meta && meta.defaults) || {} }, null);
  if (trade === fallback) delete entry.trade; // 等於預設值 → 不留冗餘欄位
  else entry.trade = trade;
  return { ...meta, tickers: { ...tickers, [ticker]: entry } };
}

// 寫入接口的門禁：server 聽的是所有網卡，而且 CORS 開 *，所以兩道都要：
//   1. 連線來自本機 (擋區網)
//   2. Origin 是 dashboard 自己 (擋你瀏覽器裡別的網站跨站打 localhost)；
//      沒有 Origin (curl、腳本) 視為本機工具，放行。
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
function isLocalWriter({ remoteAddress, origin, port }) {
  if (!LOOPBACK.has(remoteAddress)) return false;
  if (!origin) return true;
  return origin === `http://localhost:${port}` || origin === `http://127.0.0.1:${port}`;
}

module.exports = { tradeOf, setTrade, isLocalWriter, TRADES };
