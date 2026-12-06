/*
  美股半導體 (SOXX) 抄底儀表 — 純函式 (不碰網路 / 檔案)
  ======================================================
  資料：Yahoo SOXX 日收盤，scripts/semis.js 抓、存 public/data/semis.json。

  SOXX 2012–2026 每次從高點跌 ≥20% 的谷底：
    2015 −25% / 乖離 −18%   2018 −25% / −18%   2020 −34% / −23%
    2022 −46% / −24%        2024–25 −41% / −28%
  (乖離 = 收盤對 150 日線，≈ 30 週線；12 個月後全部 +44%~+151%)
  10–15% 的回檔一年 3–4 次，是正常波動，不算買點；所以 −20% 以下才開始看批次。

  三批：
    第 1 批：乖離 ≤ −18% 或 跌幅 ≤ −38%  (猜底)
    第 2 批：乖離 ≤ −24% 或 跌幅 ≤ −45%  (猜更深的底)
    第 3 批：止跌確認 — 跌幅曾 ≤ −20% 之後，站上 MA20、MA20 翻揚、60 日低點已過 ≥10 天
  第 1、2 批觸發過就在這波 (到創新高前) 都算數，反彈也保留；
  第 3 批確認後若跌破確認時的低點 (空頭反彈失敗，例如 2026/08) 就作廢，等下一次。
*/

const MA_LONG = 150;
const MA_SHORT = 20;
const SLOPE_LAG = 5;
const LOW_WINDOW = 60;
const LOW_AGE = 10;
const CORRECTION = -0.10;
const BEAR = -0.20;
const T1 = { dev: -0.18, dd: -0.38 };
const T2 = { dev: -0.24, dd: -0.45 };

const STAGES = {
  confirmed:  { label: "止跌確認",   icon: "✅", action: "第 3 批：底部確認，買完剩下的部位；之後把 ETF 換成週線轉強的龍頭" },
  tranche2:   { label: "第 2 批買點", icon: "🩸", action: "跟過去深跌谷底一樣深：可以買第 2 批" },
  tranche1:   { label: "第 1 批買點", icon: "🔻", action: "到了歷史谷底區的入口：可以先買 1/3（之後常還會再跌一段）" },
  bear:       { label: "空頭",       icon: "📉", action: "跌幅夠了但乖離還不夠深：還沒恐慌，資金先放 BOXX 等" },
  correction: { label: "回檔",       icon: "↘️", action: "10–20% 回檔一年好幾次，不是循環底部" },
  normal:     { label: "正常",       icon: "·",  action: "距高點不到 10%" },
};

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Yahoo 的分割還原有時只做一半 (2026/11/05 SOXX 1 拆 3：10/30 以前除了 3，11/02–11/04 沒除)。
// 對每個分割事件 {date, ratio}：在分割日之前找「單日 ≈ ×ratio 的跳升」= 還原的斷點，
// 斷點到分割前一天除以 ratio；找不到斷點但分割當天 ≈ ÷ratio 的跳水 → 分割前整段都沒還原。
// 正常單日漲跌不會到 ×ratio 的 ±25% (3 拆 → 2.25~3.75 倍)，所以分割當天大跌也不會誤判。
const nearRatio = (x, r) => x > r * 0.75 && x < r * 1.25;
function fixSplits(series, splits) {
  const out = (series || []).map((p) => ({ ...p }));
  for (const { date, ratio } of splits || []) {
    if (!(ratio > 1)) continue; // 只處理正向分割
    const k = out.findIndex((p) => p.date >= date);
    if (k <= 0) continue;
    let from = -1;
    for (let j = k - 1; j >= 1; j--) {
      if (nearRatio(out[j].close / out[j - 1].close, ratio)) { from = j; break; }
    }
    if (from < 0 && nearRatio(out[k - 1].close / out[k].close, ratio)) from = 0;
    if (from < 0) continue;
    for (let j = from; j < k; j++) out[j].close /= ratio;
  }
  return out;
}

const MAX_DAILY_MOVE = 0.35;
function checkSeries(series) {
  for (let i = 1; i < series.length; i++) {
    const m = series[i].close / series[i - 1].close - 1;
    if (Math.abs(m) > MAX_DAILY_MOVE) {
      throw new Error(`${series[i].date} 單日跳動 ${(m * 100).toFixed(0)}%，疑似分割沒還原`);
    }
  }
  return series;
}

function semiGauge(series) {
  const s = series || [];
  const n = s.length;
  if (n < MA_LONG) return null;
  const closes = s.map((p) => p.close);
  const maAt = (i, w) => (i + 1 >= w ? avg(closes.slice(i + 1 - w, i + 1)) : null);

  // 這一波的高點 = 整段資料的最高收盤 (呼叫端給 ~2 年)
  let pk = 0;
  for (let i = 1; i < n; i++) if (closes[i] >= closes[pk]) pk = i;

  // 從高點之後逐日掃，記下各條件第一次成立的日子
  const hits = [null, null, null];
  let wasBear = false;
  let ma20 = null, ma20Prev = null, lowIdx = null, confirmLow = null;
  for (let i = pk + 1; i < n; i++) {
    const c = closes[i];
    const dd = c / closes[pk] - 1;
    const ma = maAt(i, MA_LONG);
    const dev = ma ? c / ma - 1 : 0;
    if (dd <= BEAR) wasBear = true;
    const at = { date: s[i].date, close: c };
    if (!hits[0] && (dev <= T1.dev || dd <= T1.dd)) hits[0] = at;
    if (!hits[1] && (dev <= T2.dev || dd <= T2.dd)) hits[1] = at;
    ma20 = maAt(i, MA_SHORT);
    ma20Prev = maAt(i - SLOPE_LAG, MA_SHORT);
    const from = Math.max(0, i + 1 - LOW_WINDOW);
    lowIdx = from;
    for (let k = from; k <= i; k++) if (closes[k] < closes[lowIdx]) lowIdx = k;
    const ok = wasBear && ma20 != null && ma20Prev != null && c > ma20 && ma20 > ma20Prev && i - lowIdx >= LOW_AGE;
    // 確認後又跌破確認時那個低點 = 空頭反彈失敗 → 作廢，等下一次止跌重新確認
    if (hits[2] && c < confirmLow) hits[2] = null;
    if (!hits[2] && ok) { hits[2] = at; confirmLow = closes[lowIdx]; }
  }

  const last = closes[n - 1];
  const ma150 = maAt(n - 1, MA_LONG);
  const drawdown = last / closes[pk] - 1;
  const ma20Now = maAt(n - 1, MA_SHORT);
  const ma20Then = maAt(n - 1 - SLOPE_LAG, MA_SHORT);
  const lowNow = (() => {
    let j = Math.max(0, n - LOW_WINDOW);
    for (let k = j; k < n; k++) if (closes[k] < closes[j]) j = k;
    return j;
  })();

  const price1 = Math.max(ma150 * (1 + T1.dev), closes[pk] * (1 + T1.dd));
  const price2 = Math.max(ma150 * (1 + T2.dev), closes[pk] * (1 + T2.dd));

  let stage = "normal";
  if (hits[2]) stage = "confirmed";
  else if (hits[1]) stage = "tranche2";
  else if (hits[0]) stage = "tranche1";
  else if (drawdown <= BEAR) stage = "bear";
  else if (drawdown <= CORRECTION) stage = "correction";

  return {
    date: s[n - 1].date,
    close: last,
    peak: { date: s[pk].date, close: closes[pk] },
    drawdown,
    ma150,
    dev150: last / ma150 - 1,
    ma20: ma20Now,
    low60: { date: s[lowNow].date, close: closes[lowNow], daysAgo: n - 1 - lowNow },
    confirm: {
      wasBear,
      aboveMa20: ma20Now != null && last > ma20Now,
      ma20Rising: ma20Now != null && ma20Then != null && ma20Now > ma20Then,
      lowAged: n - 1 - lowNow >= LOW_AGE,
    },
    tranches: [
      { key: "t1", hit: hits[0], price: price1, gap: price1 / last - 1 },
      { key: "t2", hit: hits[1], price: price2, gap: price2 / last - 1 },
      { key: "t3", hit: hits[2], price: null, gap: null },
    ],
    stage,
    thresholds: { t1: T1, t2: T2, bear: BEAR },
  };
}

module.exports = { semiGauge, fixSplits, checkSeries, STAGES };
