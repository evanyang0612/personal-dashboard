/*
  散戶投降檢查表 — 純函式 (資料抓取在 scripts/capitulation.js)

  核心三項 (兩項成立 = 投降)：
    1. 正 2 融資張數從高點減少 ≥10%      (margin.json lev.gauge.fromPeak)
    2. 大盤融資金額從高點減少 ≥12%       (margin.json gauge.fromPeak，同融資卡第一批門檻)
    3. 台股情緒最終分數 ≤10              (sentiment.json TW.final.score)
  確認止跌：近 10 日內出現「爆量長下影線」，之後 3 個交易日不破那天低點。

  追繳線估算：融資成數 6 成 → 買進維持率 166.7%，跌到 130% 追繳 → 價格 = 成本 × 0.78。
  正 2 ≈ 指數 2 倍，所以指數跌幅 ≈ 正 2 跌幅 / 2 (忽略耗損，實際會更早到)。
*/

const LOAN_RATIO = 0.6;
const CALL_MAINT = 1.3;
const CALL_RATIO = LOAN_RATIO * CALL_MAINT; // 0.78

const CORE = { lev: -0.10, margin: -0.12, sentiment: 10 };
const CANDLE = { lookback: 10, avgDays: 20, volRatio: 1.5, closePos: 0.6, holdDays: 3 };

// 用 cost 融資買正 2 的人，指數到哪會被追繳；已經破線回 null
function callIndexLevel(cost, levNow, indexNow) {
  const callPrice = cost * CALL_RATIO;
  if (callPrice >= levNow) return null;
  const levDrop = 1 - callPrice / levNow;
  return indexNow * (1 - levDrop / 2);
}

// closes: [{date, close}] 正 2 (00631L) 收盤，舊→新；lev: margin.json lev.series
function callLines({ closes, lev, indexClose, code = "00631L", days = 5 }) {
  if (!closes?.length || !indexClose) return [];
  const px = Object.fromEntries(closes.map((c) => [c.date, c.close]));
  const now = closes[closes.length - 1];
  const tier = (key, label, cost) => ({
    key, label, cost, callPrice: cost * CALL_RATIO, index: callIndexLevel(cost, now.close, indexClose),
  });
  const out = [];

  // 近 N 日新增融資的加權成本 (用當天收盤近似)
  const s = (lev || []).filter((r) => r.units?.[code] != null).slice(-(days + 1));
  let w = 0, sum = 0;
  for (let i = 1; i < s.length; i++) {
    const add = s[i].units[code] - s[i - 1].units[code];
    const p = px[s[i].date];
    if (add > 0 && p) { w += add; sum += add * p; }
  }
  if (w > 0) out.push({ ...tier("recent", `近 ${days} 日加碼的融資`, sum / w), units: w });
  if (closes.length >= 2) out.push(tier("prev", `前一日 (${closes[closes.length - 2].date}) 接的`, closes[closes.length - 2].close));
  out.push(tier("today", `今天 (${now.date}) 收盤接的`, now.close));
  return out;
}

// bars: 加權指數 [{date, open, high, low, close}]；turnover: 成交金額 [{date, value}]，舊→新
function candleMetrics(bars, tvByDate, tvDates, i) {
  const b = bars[i];
  const k = tvDates.indexOf(b.date);
  const prior = k >= CANDLE.avgDays ? tvDates.slice(k - CANDLE.avgDays, k).map((d) => tvByDate[d]) : null;
  const avg = prior ? prior.reduce((a, x) => a + x, 0) / prior.length : null;
  const range = b.high - b.low;
  const body = Math.abs(b.close - b.open);
  const lowerShadow = Math.min(b.open, b.close) - b.low;
  return {
    date: b.date,
    volRatio: avg && tvByDate[b.date] ? tvByDate[b.date] / avg : null,
    closePos: range > 0 ? (b.close - b.low) / range : null,
    lowerShadow, body, low: b.low, close: b.close,
  };
}

function candleSignal(bars, turnover) {
  if (!bars?.length) return { status: "none", signal: null, today: null };
  const tvByDate = Object.fromEntries((turnover || []).map((t) => [t.date, t.value]));
  const tvDates = (turnover || []).map((t) => t.date);
  const at = (i) => candleMetrics(bars, tvByDate, tvDates, i);
  const isSignal = (m) => m.volRatio != null && m.volRatio >= CANDLE.volRatio
    && m.closePos != null && m.closePos >= CANDLE.closePos && m.lowerShadow >= m.body;

  const today = at(bars.length - 1);
  for (let i = bars.length - 1; i >= Math.max(0, bars.length - CANDLE.lookback); i--) {
    const m = at(i);
    if (!isSignal(m)) continue;
    const after = bars.slice(i + 1);
    const broken = after.some((b) => b.low < m.low);
    const status = broken ? "broken" : after.length >= CANDLE.holdDays ? "held" : "pending";
    return { status, signal: m, daysAfter: after.length, today };
  }
  return { status: "none", signal: null, today };
}

function checklist({ levGauge, marginGauge, sentiment, candle }) {
  const lv = levGauge?.fromPeak ?? null;
  const mv = marginGauge?.fromPeak ?? null;
  const items = [
    { key: "lev", core: true, label: "正 2 融資從高點減少", value: lv, target: CORE.lev, ok: lv != null && lv <= CORE.lev, date: levGauge?.date },
    { key: "margin", core: true, label: "大盤融資從高點減少", value: mv, target: CORE.margin, ok: mv != null && mv <= CORE.margin, date: marginGauge?.date },
    { key: "sentiment", core: true, label: "台股情緒分數", value: sentiment ?? null, target: CORE.sentiment, ok: sentiment != null && sentiment <= CORE.sentiment },
    { key: "candle", core: false, label: "爆量長下影線且 3 日不破低", value: candle?.status ?? null, ok: candle?.status === "held" },
  ];
  const core = items.filter((x) => x.core && x.ok).length;
  const verdict = core >= 2 ? (candle?.status === "held" ? "confirmed" : "capitulation") : core === 1 ? "watch" : "none";
  return { items, core, verdict };
}

const RANK = { capitulation: 1, confirmed: 2 };
// 只在升級時推 (投降 → 確認止跌)；核心訊號全消失才重新武裝
function alertDecision(verdict, prev) {
  if (verdict === "none") return { alert: null, state: null };
  const r = RANK[verdict] || 0;
  if (r > (RANK[prev] || 0)) return { alert: verdict, state: verdict };
  return { alert: null, state: prev ?? null };
}

const VERDICTS = {
  confirmed: { label: "投降 + 止跌確認", icon: "🏳️", color: "#22c55e" },
  capitulation: { label: "投降中", icon: "🏳️", color: "#84cc16" },
  watch: { label: "接近投降", icon: "⚠️", color: "#f59e0b" },
  none: { label: "恐慌未投降", icon: "⏳", color: "#94a3b8" },
};

module.exports = { CALL_RATIO, CORE, CANDLE, VERDICTS, callIndexLevel, callLines, candleSignal, checklist, alertDecision };
