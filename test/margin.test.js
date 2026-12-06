/*
  lib/margin.js 的單元測試 — node --test test/*.test.js
  台股融資去槓桿儀表：4 週 (20 交易日) / 8 週 (40 交易日) 變化、距高點、階段判斷、
  離買點線還差多少。門檻來自 2014–2026 回測 (各窗口最差 5%)：4 週 −12% / 8 週 −20%。
*/

const test = require("node:test");
const assert = require("node:assert");

const G = require("../lib/margin");

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
// n 個交易日，值由 f(i) 決定；日期只要可排序
const series = (n, f) => Array.from({ length: n }, (_, i) => ({ date: String(20260000 + i), value: f(i) }));

// ── mergeSeries ─────────────────────────────────────────────────────────────
test("mergeSeries：依日期合併、去重 (新資料覆蓋舊的)、排序、只留最近 N 筆", () => {
  const a = [{ date: "20261101", value: 1 }, { date: "20261103", value: 3 }];
  const b = [{ date: "20261102", value: 2 }, { date: "20261103", value: 30 }];
  assert.deepStrictEqual(G.mergeSeries(a, b), [
    { date: "20261101", value: 1 }, { date: "20261102", value: 2 }, { date: "20261103", value: 30 },
  ]);
  assert.deepStrictEqual(G.mergeSeries(a, b, 2).map((p) => p.date), ["20261102", "20261103"]);
});

// ── marginGauge：變化量 ─────────────────────────────────────────────────────
test("marginGauge：4 週 = 對 20 個交易日前、8 週 = 對 40 個交易日前", () => {
  const s = series(41, (i) => (i === 0 ? 1000 : i === 20 ? 900 : i === 40 ? 810 : 950));
  const g = G.marginGauge(s);
  near(g.ch4w, 810 / 900 - 1);
  near(g.ch8w, 810 / 1000 - 1);
  assert.strictEqual(g.value, 810);
});

test("marginGauge：資料不足 40 天時 8 週為 null，不足 20 天時回傳 null", () => {
  assert.strictEqual(G.marginGauge(series(30, () => 100)).ch8w, null);
  assert.strictEqual(G.marginGauge(series(10, () => 100)), null);
});

test("marginGauge：距近 60 個交易日高點的跌幅，記下高點日期", () => {
  const s = series(61, (i) => (i === 30 ? 1200 : 1000));
  const g = G.marginGauge(s);
  assert.strictEqual(g.peak.date, s[30].date);
  near(g.fromPeak, 1000 / 1200 - 1);
});

test("marginGauge：近 20 個交易日最大單日減少", () => {
  const s = series(41, (i) => (i < 35 ? 1000 : i === 35 ? 960 : 950));
  const g = G.marginGauge(s);
  assert.strictEqual(g.biggestDrop.date, s[35].date);
  near(g.biggestDrop.pct, -0.04);
  assert.strictEqual(g.biggestDrop.amount, -40);
});

// ── 階段 ────────────────────────────────────────────────────────────────────
const withChanges = (c4, c8) => series(41, (i) => (i === 0 ? 1000 : i === 20 ? 1000 * (1 + c8) / (1 + c4) : i === 40 ? 1000 * (1 + c8) : 1000));

test("stage：8 週 ≤ −20% → 全面去槓桿 (第二批)", () => {
  assert.strictEqual(G.marginGauge(withChanges(-0.05, -0.21)).stage, "capitulation_full");
});

test("stage：4 週 ≤ −12% → 斷頭潮 (第一批)", () => {
  assert.strictEqual(G.marginGauge(withChanges(-0.13, -0.10)).stage, "capitulation");
});

test("stage：4 週 ≤ −6% → 去槓桿中 (還不到買點)", () => {
  assert.strictEqual(G.marginGauge(withChanges(-0.06, 0.015)).stage, "deleveraging");
});

test("stage：4 週 ≥ +10% → 槓桿快速增加 (歷史上是多頭動能，不是賣點)", () => {
  assert.strictEqual(G.marginGauge(withChanges(0.11, 0.15)).stage, "leveraging");
});

test("stage：其他 → normal", () => {
  assert.strictEqual(G.marginGauge(withChanges(-0.02, 0.03)).stage, "normal");
});

// ── 離買點線還差多少 ────────────────────────────────────────────────────────
test("toFirst / toSecond：還要再減少多少 (同單位)；已經到了就是 0", () => {
  // 4 週前 1000、8 週前 1000、現在 940 → 4 週線 880 還差 60，8 週線 800 還差 140
  const s = series(41, (i) => (i === 40 ? 940 : 1000));
  const g = G.marginGauge(s);
  near(g.toFirst, 60);
  near(g.toSecond, 140);
  const deep = G.marginGauge(series(41, (i) => (i === 40 ? 700 : 1000)));
  assert.strictEqual(deep.toFirst, 0);
  assert.strictEqual(deep.toSecond, 0);
});

test("STAGES：每個階段都有標籤與動作說明", () => {
  for (const k of ["capitulation_full", "capitulation", "deleveraging", "leveraging", "normal"]) {
    assert.ok(G.STAGES[k].label && G.STAGES[k].action, k);
  }
});

// ── 正 2 ETF 融資 (00631L / 00685L / 00663L / 00675L) ───────────────────────
// 單位：張。啟發式門檻 (沒有回測，正 2 融資規模 2025 後才變大)：
//   5 日 ≥ +10% → 散戶逆勢加槓桿 (未爆彈)；距 60 日高點 ≤ −10% → 斷頭/去槓桿中；≤ −30% → 槓桿洗清
const twse = (rows) => ({
  stat: "OK",
  tables: [
    { title: "信用交易統計", data: [["融資(交易單位)", "1", "2", "3", "4", "5"], ["融資金額(仟元)", "1", "2", "3", "4", "577,000,000"]] },
    { title: "融資融券彙總 (全部)", data: rows },
  ],
});
const etfRow = (code, bal) => [code, "名稱", "1", "1", "0", "0", bal, "0", "0", "0", "0", "0", "0", "0", "0", " "];

test("parseMarginAll：同一份 selectType=ALL 回應拆出大盤融資金額與各檔正 2 融資張數", () => {
  const j = twse([etfRow("2330", "9,999"), etfRow("00631L", "348,728"), etfRow("00685L", "339,212")]);
  const r = G.parseMarginAll(j, "20261105");
  assert.deepStrictEqual(r.margin, { date: "20261105", value: 577000000 });
  assert.deepStrictEqual(r.lev, { date: "20261105", units: { "00631L": 348728, "00685L": 339212 }, total: 687940 });
});

test("parseMarginAll：假日 / 還沒公布 → 兩者都是 null", () => {
  assert.deepStrictEqual(G.parseMarginAll({ stat: "很抱歉，沒有符合條件的資料!" }, "20261107"), { margin: null, lev: null });
});

const levSeries = (n, f) => Array.from({ length: n }, (_, i) => ({ date: String(20260000 + i), total: f(i), units: {} }));

test("levGauge：5 日 / 20 日變化、距 60 日高點", () => {
  const s = levSeries(61, (i) => (i === 10 ? 1200 : i === 40 ? 800 : i === 55 ? 900 : 1000));
  const g = G.levGauge(s);
  near(g.ch5d, 1000 / 900 - 1);
  near(g.ch20d, 1000 / 800 - 1);
  assert.strictEqual(g.peak.date, s[10].date);
  near(g.fromPeak, 1000 / 1200 - 1);
  assert.strictEqual(g.total, 1000);
});

test("levGauge：資料不足 6 天回傳 null；不足 21 天 ch20d 為 null", () => {
  assert.strictEqual(G.levGauge(levSeries(5, () => 1)), null);
  assert.strictEqual(G.levGauge(levSeries(10, () => 1)).ch20d, null);
});

test("levGauge stage：距高點 ≤ −30% → flushed (槓桿洗清)", () => {
  assert.strictEqual(G.levGauge(levSeries(30, (i) => (i === 0 ? 1000 : i === 29 ? 690 : 900))).stage, "flushed");
});

test("levGauge stage：距高點 ≤ −10% → unwinding (斷頭/去槓桿中)，優先於 5 日暴增", () => {
  assert.strictEqual(G.levGauge(levSeries(30, (i) => (i === 0 ? 1000 : i === 29 ? 880 : 700))).stage, "unwinding");
});

test("levGauge stage：5 日 ≥ +10% → piling (逆勢加槓桿)", () => {
  assert.strictEqual(G.levGauge(levSeries(30, (i) => (i === 29 ? 1100 : 1000))).stage, "piling");
});

test("levGauge stage：其他 → normal；LEV_STAGES 都有標籤與動作", () => {
  assert.strictEqual(G.levGauge(levSeries(30, () => 1000)).stage, "normal");
  for (const k of ["flushed", "unwinding", "piling", "normal"]) assert.ok(G.LEV_STAGES[k].label && G.LEV_STAGES[k].action, k);
});

// ── 大盤融資維持率 ──────────────────────────────────────────────────────────
// 維持率 = Σ(個股融資餘額張數 × 1000 × 收盤價) ÷ 融資金額。
// 作者的經驗區間 (未回測)：≤140 中長期低點、≥180 相對高點；130 是個別戶的追繳線。
const miIndex = (rows) => ({
  stat: "OK",
  tables: [
    { title: "價格指數", fields: ["指數", "收盤指數"], data: [["發行量加權股價指數", "36,667.40"]] },
    { title: "每日收盤行情", fields: ["證券代號", "證券名稱", "成交股數", "成交筆數", "成交金額", "開盤價", "最高價", "最低價", "收盤價", "漲跌(+/-)", "漲跌價差", "最後揭示買價"], data: rows },
  ],
});
const px = (code, close, bid = "0") => [code, "名稱", "1", "1", "1", "1", "1", "1", close, "-", "0", bid];

test("parseClosePrices：找出有「證券代號 / 收盤價」欄位的表；沒成交 (--) 用最後揭示買價，都沒有就略過", () => {
  const p = G.parseClosePrices(miIndex([px("2330", "2,035.00"), px("1808", "--", "41.50"), px("9999", "--", "--")]));
  assert.deepStrictEqual(p, { 2330: 2035, 1808: 41.5 });
  assert.deepStrictEqual(G.parseClosePrices({ stat: "很抱歉，沒有符合條件的資料!" }), null);
});

test("parseMarginAll：也回傳全部個股融資今日餘額 (張)，給維持率用", () => {
  const j = twse([etfRow("2330", "9,999"), etfRow("00631L", "348,728")]);
  assert.deepStrictEqual(G.parseMarginAll(j, "20261105").units, { 2330: 9999, "00631L": 348728 });
});

test("maintenanceRatio：市值 ÷ 融資金額 (仟元)；回報有價格的張數占比", () => {
  // 2330：10 張 × 1000 × 2000 = 2,000 萬；1808：5 張 × 1000 × 40 = 20 萬；9999 沒價格
  const r = G.maintenanceRatio({ date: "20261119", loanThousand: 15000, units: { 2330: 10, 1808: 5, 9999: 5 }, prices: { 2330: 2000, 1808: 40 } });
  assert.strictEqual(r.date, "20261119");
  near(r.ratio, (20000000 + 200000) / 15000000);
  assert.strictEqual(r.mvThousand, 20200);
  assert.strictEqual(r.loanThousand, 15000);
  near(r.coverage, 15 / 20);
  assert.strictEqual(G.maintenanceRatio({ date: "x", loanThousand: 0, units: {}, prices: {} }), null);
});

const mSeries = (vals) => vals.map((ratio, i) => ({ date: String(20260000 + i), ratio }));

test("maintGauge：最新值、5 日變化 (百分點)、一年 (250 日) 高低點、到 140 / 130 要再跌多少", () => {
  const s = mSeries([1.9, ...Array(250).fill(1.7), 1.5, 1.45, 1.44, 1.43, 1.42, 1.48]);
  const g = G.maintGauge(s);
  assert.strictEqual(g.ratio, 1.48);
  near(g.ch5d, 1.48 - 1.5);
  near(g.hi.ratio, 1.7); // 1.9 已經超過 250 日窗
  near(g.lo.ratio, 1.42);
  near(g.toLow, 1.4 / 1.48 - 1);
  near(g.toCall, 1.3 / 1.48 - 1);
  assert.strictEqual(G.maintGauge([]), null);
});

test("maintGauge zone：≤130 extreme、≤140 low、≤150 near、≥180 high、其他 neutral", () => {
  const z = (r) => G.maintGauge(mSeries([1.6, r])).zone;
  assert.strictEqual(z(1.29), "extreme");
  assert.strictEqual(z(1.38), "low");
  assert.strictEqual(z(1.479), "near");
  assert.strictEqual(z(1.65), "neutral");
  assert.strictEqual(z(1.85), "high");
  for (const k of ["extreme", "low", "near", "neutral", "high"]) assert.ok(G.MAINT_ZONES[k].label && G.MAINT_ZONES[k].action, k);
});
