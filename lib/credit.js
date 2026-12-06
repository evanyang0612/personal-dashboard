/*
  美國信用壓力 — 純函式 (不碰網路 / 檔案)
  ======================================
  問的是：股市的下跌有沒有從「股價修正」擴散成「借不到錢 / 金融體系出問題」。
  2000、2008 是後者 (S&P −49% / −57%)；2011、2015、2018 只有股市修正 (−14%~−20%)。

  兩種訊號 (門檻是經驗值、沒有回測)：
    觸發條件 — 出現 2 個以上 = 擴散，美股買回延後
      高收益債利差 ≥ 5% (2022 熊市水準)、投資級債利差 ≥ 1.5%、
      聖路易金融壓力指數 > 0 (高於歷史平均)、MOVE ≥ 130 (公債恐慌)、
      什麼都賣：股市大跌的日子 10 年債殖利率反而上升 (正常是資金逃進公債)
    裂縫 — 最弱的環節，通常比主體早出事 (2007 年先是次貸)
      CCC 級債利差、私募信貸 BDC (BIZD)、區域銀行 (KRE)
*/

const CREDIT_ZONES = {
  calm:      { label: "信用平穩", icon: "🟢", color: "#22c55e", action: "債市沒有壓力：股市的下跌還停在估值修正" },
  cracks:    { label: "局部裂縫", icon: "🟡", color: "#fbbf24", action: "最弱的環節在惡化，主體還穩：盯高收益債利差 5% 與金融壓力指數轉正" },
  alert:     { label: "警戒",     icon: "🟠", color: "#f97316", action: "1 個觸發條件亮了：美股買回只做第 1 批，再亮一個就暫停" },
  contagion: { label: "擴散",     icon: "🔴", color: "#ef4444", action: "2 個以上觸發：下跌正擴散到信用市場，美股買回延後、台股第 1、2 批減量" },
};

// key → 設定。win1 / win3 = 1 個月 / 3 個月前是幾筆 (日資料 21 / 63，週資料 4 / 13)
const METRICS = {
  hy:     { label: "高收益債利差", trigger: true,  warn: 4,     alarm: 5,   win1: 21, win3: 63, unit: "%" },
  ig:     { label: "投資級債利差", trigger: true,  warn: 1.2,   alarm: 1.5, win1: 21, win3: 63, unit: "%" },
  stlfsi: { label: "金融壓力指數", trigger: true,  warn: -0.25, alarm: 0,   win1: 4,  win3: 13, unit: "" },
  move:   { label: "MOVE 公債波動", trigger: true, warn: 100,   alarm: 130, win1: 21, win3: 63, unit: "" },
  ccc:    { label: "CCC 級債利差", trigger: false, warn: 10,    alarm: 13,  win1: 21, win3: 63, unit: "%" },
  bizd:   { label: "私募信貸 BIZD", trigger: false, warn: 0.1,  alarm: 0.2, drawdown: true },
  kre:    { label: "區域銀行 KRE",  trigger: false, warn: 0.1,  alarm: 0.2, drawdown: true },
};
const DASH = { label: "什麼都賣", trigger: true, warn: 1, alarm: 2, drop: -0.015, days: 10 };

function parseFredCsv(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const [date, v] = line.split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) continue;
    const value = Number(v);
    if (v === "." || v === "" || !Number.isFinite(value)) continue;
    out.push({ date, value });
  }
  return out;
}

const levelOf = (v, { warn, alarm }) => (v >= alarm ? "alarm" : v >= warn ? "warn" : "ok");

function metric(s, th, win1, win3) {
  if (!s || !s.length) return null;
  const n = s.length, last = s[n - 1];
  const ago = (k) => (n > k ? last.value - s[n - 1 - k].value : null);
  return { date: last.date, value: last.value, ch1m: ago(win1), ch3m: ago(win3), level: levelOf(last.value, th) };
}

// 距近 1 年 (252 筆) 高點的跌幅，正數
function drawdownMetric(s, th) {
  if (!s || !s.length) return null;
  const win = s.slice(-252);
  const hi = Math.max(...win.map((p) => p.value));
  const last = s[s.length - 1];
  const value = hi > 0 ? 1 - last.value / hi : 0;
  return { date: last.date, value, close: last.value, high: hi, level: levelOf(value, th) };
}

// 最近 N 個交易日裡，S&P 跌 ≥1.5% 的日子有幾天 10 年債殖利率反而上升
function dashForCash(spx, tnx, { drop = DASH.drop, days = DASH.days } = {}) {
  if (!spx || spx.length < 2 || !tnx || tnx.length < 2) return null;
  const y = new Map(tnx.map((p) => [p.date, p.value]));
  const hits = [];
  let downDays = 0;
  const start = Math.max(1, spx.length - days);
  for (let i = start; i < spx.length; i++) {
    const r = spx[i].value / spx[i - 1].value - 1;
    if (r > drop) continue;
    const a = y.get(spx[i - 1].date), b = y.get(spx[i].date);
    if (a == null || b == null) continue;
    downDays++;
    if (b > a) hits.push(spx[i].date);
  }
  hits.reverse();
  return { date: spx[spx.length - 1].date, value: hits.length, downDays, days: hits, level: levelOf(hits.length, DASH) };
}

function creditGauge(inp = {}) {
  const metrics = {};
  for (const [key, cfg] of Object.entries(METRICS)) {
    const m = cfg.drawdown ? drawdownMetric(inp[key], cfg) : metric(inp[key], cfg, cfg.win1, cfg.win3);
    metrics[key] = m && { key, label: cfg.label, trigger: cfg.trigger, unit: cfg.unit ?? "", warn: cfg.warn, alarm: cfg.alarm, drawdown: !!cfg.drawdown, ...m };
  }
  const d = dashForCash(inp.spx, inp.tnx);
  metrics.dash = d && { key: "dash", label: DASH.label, trigger: true, warn: DASH.warn, alarm: DASH.alarm, ...d };

  const all = Object.values(metrics).filter(Boolean);
  if (!all.length) return null;
  const triggers = all.filter((m) => m.trigger && m.level === "alarm");
  const cracks = all.filter((m) => !m.trigger && m.level !== "ok");
  const zone = triggers.length >= 2 ? "contagion" : triggers.length === 1 ? "alert" : cracks.length ? "cracks" : "calm";
  return {
    date: all.map((m) => m.date).sort().pop(),
    zone,
    triggered: triggers.length,
    triggers: triggers.map((m) => ({ key: m.key, label: m.label })),
    cracks: cracks.map((m) => ({ key: m.key, label: m.label, level: m.level })),
    metrics,
  };
}

module.exports = { CREDIT_ZONES, METRICS, parseFredCsv, metric, drawdownMetric, dashForCash, creditGauge };
