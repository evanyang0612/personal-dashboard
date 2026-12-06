/*
  台股 (上市) 成交量 / 價量 / 漲跌家數 — 純函式
  ============================================
  資料：證交所 MI_INDEX type=ALLBUT0999 (scripts/margin.js 算融資維持率時同一份)。
    成交值 = 「大盤統計資訊」總計(1~15) 成交金額 (含 ETF、權證)
    漲跌家數 = 「漲跌證券數合計」的「股票」欄 (不含 ETF / 權證)

  價量 (經驗值、沒有回測)：成交值對前 20 日均量
    下跌 + ≥1.3× → 爆量下殺 (恐慌賣壓，常在急殺段後段出現)
    下跌 + <1×   → 量縮下跌 (可能是賣壓減輕，也可能是跌停鎖死、沒人承接)
    上漲 + ≥1.2× → 價漲量增 (有新資金承接)
    上漲 + <1×   → 價漲量縮 (反彈沒人追)
  漲跌幅 < 0.5% 的日子不判斷。
*/

const PANIC = 1.3;
const THRUST = 1.2;
const MIN_MOVE = 0.005;

const PV = {
  panic:     { label: "爆量下殺", icon: "🩸", action: "恐慌賣壓湧出：常出現在急殺段後段，但要等跌停家數明顯減少才算賣壓出清" },
  quietDown: { label: "量縮下跌", icon: "📉", action: "量縮不一定是賣壓耗盡：跌停鎖死、沒人承接時量也會縮，搭配跌停家數一起看" },
  thrust:    { label: "價漲量增", icon: "💪", action: "反彈有量、有資金承接：築底的必要條件之一，看上漲家數能不能連續多於下跌" },
  weakRally: { label: "價漲量縮", icon: "🫥", action: "反彈沒人追：空頭裡的無量反彈，是減碼的機會，不是買點" },
  neutral:   { label: "量價平穩", icon: "·",  action: "沒有明顯的價量訊號" },
};

const num = (x) => Number(String(x).replace(/,/g, ""));
const findTable = (j, re) => (j.tables || []).find((t) => re.test(t.title || ""));
// "993(128)" → [993, 128]
const pair = (s) => {
  const m = /([\d,]+)\s*\(([\d,]+)\)/.exec(String(s));
  return m ? [num(m[1]), num(m[2])] : [num(s), 0];
};

function parseMarketDay(j, ymd) {
  if (j?.stat !== "OK" || !j.tables) return null;
  const idx = findTable(j, /價格指數\(臺灣證券交易所\)/)?.data?.find((r) => r[0] === "發行量加權股價指數");
  const stat = findTable(j, /大盤統計資訊/)?.data?.find((r) => String(r[0]).startsWith("總計"));
  const ad = findTable(j, /漲跌證券數合計/);
  if (!idx || !stat || !ad) return null;
  const col = ad.fields.indexOf("股票");
  const row = (re) => ad.data.find((r) => re.test(r[0]));
  const [up, limitUp] = pair(row(/^上漲/)?.[col]);
  const [down, limitDown] = pair(row(/^下跌/)?.[col]);
  return {
    date: ymd,
    close: num(idx[1]),
    chgPct: Math.round(num(idx[4]) * 100) / 10000, // 已含正負號；"-4.40" → -0.044
    value: Math.round(num(stat[1]) / 1e7) / 10, // 元 → 億，一位小數
    up, limitUp, down, limitDown, flat: num(row(/^持平/)?.[col] ?? 0),
  };
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function volumeGauge(series) {
  const s = series || [];
  const n = s.length;
  if (n < 21) return null;
  const now = s[n - 1];
  const avg20 = avg(s.slice(n - 21, n - 1).map((d) => d.value));
  const ratio = now.value / avg20;
  const win = s.slice(-20);
  const upAvg = avg(win.filter((d) => d.chgPct > 0).map((d) => d.value));
  const downAvg = avg(win.filter((d) => d.chgPct < 0).map((d) => d.value));

  let pv = "neutral";
  if (now.chgPct <= -MIN_MOVE) pv = ratio >= PANIC ? "panic" : ratio < 1 ? "quietDown" : "neutral";
  else if (now.chgPct >= MIN_MOVE) pv = ratio >= THRUST ? "thrust" : ratio < 1 ? "weakRally" : "neutral";

  return {
    date: now.date, close: now.close, chgPct: now.chgPct, value: now.value,
    avg20, ratio,
    // 近 20 日上漲日均量 ÷ 下跌日均量：<1 代表跌的時候量比較大 (賣壓主導)
    upDownVol: upAvg != null && downAvg ? upAvg / downAvg : null,
    pv,
    breadth: {
      up: now.up, down: now.down, limitUp: now.limitUp, limitDown: now.limitDown, flat: now.flat,
      limitDown5: avg(s.slice(-5).map((d) => d.limitDown)),
      upDays10: s.slice(-10).filter((d) => d.up > d.down).length,
    },
    thresholds: { panic: PANIC, thrust: THRUST, minMove: MIN_MOVE },
  };
}

module.exports = { PV, parseMarketDay, volumeGauge };
