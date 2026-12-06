/*
  台股融資去槓桿儀表 — 純函式 (不碰網路 / 檔案)
  ============================================
  資料：證交所「融資金額」每日餘額 (仟元)，scripts/margin.js 抓、存 public/data/margin.json。

  2014–2026 回測 (每個窗口取歷史最差 5% 當門檻，看之後加權指數報酬)：
    1–2 週大減 → 雜訊，之後報酬還不如隨便買
    4 週 ≤ −12% → 9 次，12 個月後全賺、平均 +27% (但買完常還會再跌一段)
    8 週 ≤ −20% → 5 次，12 個月後全賺、平均 +44% (都是大崩盤，出現得比較晚)
    4 週 ≥ +10% (借錢買股暴增) → 之後 6 個月反而比基準好 — 多頭動能，不是賣點
  所以 4 週線是第一批、8 週線是第二批；槓桿暴增只提示，不建議賣。
*/

const W4 = 20; // 交易日
const W8 = 40;
const PEAK_WINDOW = 60;
const FIRST = -0.12;
const SECOND = -0.20;
const DELEVERAGING = -0.06;
const LEVERAGING = 0.10;

const STAGES = {
  capitulation_full: { label: "全面去槓桿", icon: "🩸", action: "歷史上最強的買點（8 週 ≤ −20%）：可加碼第二批" },
  capitulation:      { label: "斷頭潮",     icon: "🔻", action: "4 週 ≤ −12%：可以開始分批承接第一批（之後常還會再跌一段）" },
  deleveraging:      { label: "去槓桿中",   icon: "📉", action: "還不到買點：整理名單，不追殺" },
  leveraging:        { label: "槓桿快速增加", icon: "📈", action: "散戶借錢加碼中 — 歷史上多半是多頭動能，不是賣出訊號" },
  normal:            { label: "正常",       icon: "·",  action: "融資沒有異常變化" },
};

function mergeSeries(existing, incoming, keep = 400) {
  const m = new Map();
  for (const p of existing || []) m.set(p.date, p);
  for (const p of incoming || []) m.set(p.date, p);
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-keep);
}

function marginGauge(series) {
  const s = series || [];
  const n = s.length;
  if (n < W4 + 1) return null;
  const now = s[n - 1];
  const p4 = s[n - 1 - W4];
  const p8 = n >= W8 + 1 ? s[n - 1 - W8] : null;
  const ch4w = now.value / p4.value - 1;
  const ch8w = p8 ? now.value / p8.value - 1 : null;

  const win = s.slice(-PEAK_WINDOW);
  const peak = win.reduce((a, b) => (b.value > a.value ? b : a));

  let biggestDrop = null;
  for (let i = Math.max(1, n - W4); i < n; i++) {
    const amount = s[i].value - s[i - 1].value;
    if (amount < 0 && (!biggestDrop || amount < biggestDrop.amount)) {
      biggestDrop = { date: s[i].date, amount, pct: amount / s[i - 1].value };
    }
  }

  let stage = "normal";
  if (ch8w != null && ch8w <= SECOND) stage = "capitulation_full";
  else if (ch4w <= FIRST) stage = "capitulation";
  else if (ch4w <= DELEVERAGING) stage = "deleveraging";
  else if (ch4w >= LEVERAGING) stage = "leveraging";

  return {
    date: now.date,
    value: now.value,
    ch4w,
    ch8w,
    peak: { date: peak.date, value: peak.value },
    fromPeak: now.value / peak.value - 1,
    biggestDrop,
    stage,
    // 還要再減少多少才碰到買點線 (與 value 同單位)
    toFirst: Math.max(0, now.value - p4.value * (1 + FIRST)),
    toSecond: p8 ? Math.max(0, now.value - p8.value * (1 + SECOND)) : null,
    thresholds: { first: FIRST, second: SECOND },
  };
}

// ── 正 2 ETF 融資 (張) ──────────────────────────────────────────────────────
// 「散戶融資買正 2」= 槓桿上加槓桿，大盤再跌就是下一波斷頭賣壓。
// 門檻是啟發式、沒有回測 (正 2 融資 2025 後才變大，歷史樣本太少)：
//   5 日 ≥ +10%      → 逆勢加槓桿，未爆彈
//   距 60 日高 ≤ −10% → 斷頭 / 去槓桿中
//   距 60 日高 ≤ −30% → 槓桿大致洗清 (指數若不再破底，是比較安全的加碼點)
const LEV_ETFS = ["00631L", "00685L", "00663L", "00675L"];
const LEV_PILING = 0.10;
const LEV_UNWIND = -0.10;
const LEV_FLUSHED = -0.30;
const LEV_STAGES = {
  flushed:   { label: "槓桿洗清",   icon: "🧹", action: "正 2 融資已從高點減少 3 成以上：指數若不再破底，是比較安全的加碼點" },
  unwinding: { label: "斷頭中",     icon: "🔻", action: "正 2 融資開始被砍：賣壓正在出清，還沒洗乾淨前不急著全押" },
  piling:    { label: "逆勢加槓桿", icon: "💣", action: "散戶融資買正 2 暴增：大盤再跌就是下一波斷頭賣壓，未爆彈" },
  normal:    { label: "正常",       icon: "·",  action: "正 2 融資沒有異常變化" },
};

const num = (x) => Number(String(x).replace(/,/g, ""));

// 證交所 MI_MARGN selectType=ALL 一次拿到：表 0 大盤「融資金額(仟元)」、表 1 個股融資今日餘額 (張)
function parseMarginAll(j, ymd) {
  if (j?.stat !== "OK" || !j.tables) return { margin: null, lev: null };
  const row = j.tables[0]?.data?.find((x) => String(x[0]).startsWith("融資金額"));
  const margin = row ? { date: ymd, value: num(row[5]) } : null;
  const all = {};
  for (const r of j.tables[1]?.data || []) {
    const u = num(r[6]);
    if (u > 0) all[String(r[0]).trim()] = u;
  }
  const levUnits = {};
  for (const k of LEV_ETFS) if (all[k] != null) levUnits[k] = all[k];
  const codes = Object.keys(levUnits);
  const lev = codes.length ? { date: ymd, units: levUnits, total: codes.reduce((a, k) => a + levUnits[k], 0) } : null;
  return { margin, lev, units: all };
}

function levGauge(series) {
  const s = series || [];
  const n = s.length;
  if (n < 6) return null;
  const now = s[n - 1];
  const ch5d = now.total / s[n - 6].total - 1;
  const ch20d = n >= 21 ? now.total / s[n - 21].total - 1 : null;
  const peak = s.slice(-PEAK_WINDOW).reduce((a, b) => (b.total > a.total ? b : a));
  const fromPeak = now.total / peak.total - 1;
  let stage = "normal";
  if (fromPeak <= LEV_FLUSHED) stage = "flushed";
  else if (fromPeak <= LEV_UNWIND) stage = "unwinding";
  else if (ch5d >= LEV_PILING) stage = "piling";
  return {
    date: now.date, total: now.total, units: now.units,
    ch5d, ch20d, peak: { date: peak.date, total: peak.total }, fromPeak, stage,
    thresholds: { piling: LEV_PILING, unwind: LEV_UNWIND, flushed: LEV_FLUSHED },
  };
}

// ── 大盤融資維持率 ──────────────────────────────────────────────────────────
// 維持率 = Σ(個股融資餘額張數 × 1000 × 收盤價) ÷ 融資金額 (只算上市，資料：MI_MARGN + MI_INDEX)。
// 區間是作者的經驗值、沒有回測：≤140 中長期低點、≥180 相對高點；130 是個別戶的追繳線，
// 大盤平均掉到 130 代表大量融資戶已經被追繳。
const MAINT = { CALL: 1.3, LOW: 1.4, NEAR: 1.5, HIGH: 1.8, WINDOW: 250 };
const MAINT_ZONES = {
  extreme: { label: "斷頭潮", icon: "🩸", action: "大盤平均已到追繳線：大量融資戶被斷頭，歷史上極少見的低點區" },
  low:     { label: "中長期低點區", icon: "🔻", action: "歷史上 130–140 是中長期低點：可以分批承接" },
  near:    { label: "接近低檔", icon: "⚠️", action: "離 140 不遠：準備好子彈、整理名單，還不急著出手" },
  neutral: { label: "中性", icon: "·", action: "融資戶壓力不大" },
  high:    { label: "相對高點", icon: "📈", action: "≥180 融資戶獲利豐厚、槓桿偏高：相對高點，別追" },
};

// MI_INDEX type=ALLBUT0999 → { 代號: 收盤價 }；沒成交用最後揭示買價
function parseClosePrices(j) {
  if (j?.stat !== "OK" || !j.tables) return null;
  const t = j.tables.find((x) => x.fields?.includes("證券代號") && x.fields?.includes("收盤價"));
  if (!t) return null;
  const iClose = t.fields.indexOf("收盤價");
  const iBid = t.fields.indexOf("最後揭示買價");
  const out = {};
  for (const r of t.data || []) {
    let p = num(r[iClose]);
    if (!(p > 0) && iBid >= 0) p = num(r[iBid]);
    if (p > 0) out[String(r[0]).trim()] = p;
  }
  return out;
}

function maintenanceRatio({ date, loanThousand, units, prices }) {
  if (!(loanThousand > 0) || !units || !prices) return null;
  let mv = 0, all = 0, priced = 0;
  for (const [code, u] of Object.entries(units)) {
    all += u;
    if (prices[code] > 0) { mv += u * 1000 * prices[code]; priced += u; }
  }
  if (!all) return null;
  const mvThousand = Math.round(mv / 1000);
  return { date, ratio: mvThousand / loanThousand, mvThousand, loanThousand, coverage: priced / all };
}

function maintGauge(series) {
  const s = series || [];
  const n = s.length;
  if (!n) return null;
  const now = s[n - 1];
  const win = s.slice(-MAINT.WINDOW);
  const hi = win.reduce((a, b) => (b.ratio > a.ratio ? b : a));
  const lo = win.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  const r = now.ratio;
  const zone = r <= MAINT.CALL ? "extreme" : r <= MAINT.LOW ? "low" : r <= MAINT.NEAR ? "near" : r >= MAINT.HIGH ? "high" : "neutral";
  return {
    date: now.date, ratio: r, mvThousand: now.mvThousand, loanThousand: now.loanThousand,
    ch5d: n >= 6 ? r - s[n - 6].ratio : null,
    hi: { date: hi.date, ratio: hi.ratio }, lo: { date: lo.date, ratio: lo.ratio }, days: win.length,
    // 融資金額不變時，融資股市值還要跌多少才碰到 140 / 130 (近似)
    toLow: MAINT.LOW / r - 1, toCall: MAINT.CALL / r - 1,
    zone, thresholds: { call: MAINT.CALL, low: MAINT.LOW, near: MAINT.NEAR, high: MAINT.HIGH },
  };
}

module.exports = { MAINT, MAINT_ZONES, parseClosePrices, maintenanceRatio, maintGauge, mergeSeries, marginGauge, STAGES, FIRST, SECOND, LEV_ETFS, LEV_STAGES, parseMarginAll, levGauge };
