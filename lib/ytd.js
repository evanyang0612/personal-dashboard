/*
  YTD 基準價 — 純函式。標準定義：去年最後一個交易日的收盤。
  視窗沒涵蓋到去年 (例如 11 月抓 range=6mo) 就回傳 null，不要拿視窗第一根冒充年初。
  例外：Yahoo range=ytd 從今年第一個交易日開始、不含去年 → 呼叫端傳 rangeStartsAtYear。
*/
function ytdBase(timestamps, closes, year, { rangeStartsAtYear = false } = {}) {
  let prevYearLast = null;
  let firstThisYear = null;
  for (let i = 0; i < timestamps.length; i++) {
    if (timestamps[i] == null || closes[i] == null) continue;
    const y = new Date(timestamps[i] * 1000).getUTCFullYear();
    if (y < year) prevYearLast = closes[i];
    else if (firstThisYear == null) firstThisYear = closes[i];
  }
  if (prevYearLast != null) return prevYearLast;
  return rangeStartsAtYear ? firstThisYear : null;
}

module.exports = { ytdBase };
