/*
  lib/credit.js — 美國信用壓力：債市有沒有從「股市修正」擴散成「金融體系出問題」
  資料：FRED (ICE 利差、聖路易金融壓力指數) + Yahoo (MOVE、BIZD、KRE、S&P 500、10 年債殖利率)
  門檻是經驗值、沒有回測。
*/
const test = require("node:test");
const assert = require("node:assert");
const C = require("../lib/credit");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("parseFredCsv：跳過表頭與缺值 '.'", () => {
  const csv = "observation_date,BAMLH0A0HYM2\n2026-11-17,3.40\n2026-11-18,.\n2026-11-19,3.52\n";
  assert.deepStrictEqual(C.parseFredCsv(csv), [
    { date: "2026-11-17", value: 3.4 },
    { date: "2026-11-19", value: 3.52 },
  ]);
});

const flat = (n, v, f = () => v) => Array.from({ length: n }, (_, i) => ({ date: `d${String(i).padStart(4, "0")}`, value: f(i) }));

test("metric：現值、1 個月 / 3 個月變化、燈號", () => {
  // 日資料：1 個月 = 21 筆前、3 個月 = 63 筆前
  const s = flat(100, 0, (i) => 2 + i * 0.01); // 最後一筆 2.99
  const m = C.metric(s, { warn: 2.5, alarm: 3 }, 21, 63);
  near(m.value, 2.99);
  near(m.ch1m, 0.21);
  near(m.ch3m, 0.63);
  assert.strictEqual(m.level, "warn");
  assert.strictEqual(C.metric(s, { warn: 3.5, alarm: 4 }, 21, 63).level, "ok");
  assert.strictEqual(C.metric(s, { warn: 2, alarm: 2.9 }, 21, 63).level, "alarm");
  assert.strictEqual(C.metric([], { warn: 1, alarm: 2 }, 21, 63), null);
});

test("drawdownMetric：距 1 年高點的跌幅 (正數)，越深越嚴重", () => {
  const s = flat(300, 0, (i) => (i === 250 ? 100 : i < 250 ? 80 : 88)); // 1 年內高點 100，現在 88
  const m = C.drawdownMetric(s, { warn: 0.1, alarm: 0.2 });
  near(m.value, 0.12);
  assert.strictEqual(m.level, "warn");
});

test("dashForCash：股市大跌 (≤ −1.5%) 的日子，10 年債殖利率反而上升 → 什麼都賣", () => {
  const dates = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const spx = dates.map((date, i) => ({ date, value: [100, 98, 98, 96, 96, 96, 96, 96, 96, 96, 96, 94][i] }));
  // 第 2 天 (−2%)：殖利率 +0.05 → 算；第 4 天 (−2%)：殖利率 −0.05 → 不算 (正常避險)；最後一天 (−2.1%)：+0.04 → 算
  const tnx = dates.map((date, i) => ({ date, value: [4, 4.05, 4.05, 4.0, 4, 4, 4, 4, 4, 4, 4, 4.04][i] }));
  const d = C.dashForCash(spx, tnx);
  assert.strictEqual(d.downDays, 2); // 只看最近 10 個交易日：第 4 天與最後一天
  assert.strictEqual(d.value, 1);
  assert.strictEqual(d.level, "warn");
  assert.strictEqual(d.days[0], "2026-11-12");
});

const series = (v) => flat(80, v);

test("creditGauge：觸發條件 0 個但有裂縫 → 局部裂縫；2 個以上 → 擴散", () => {
  const calm = {
    hy: series(3.5), ig: series(0.9), ccc: series(13.6), stlfsi: series(-0.9), move: series(106),
    bizd: flat(300, 0, (i) => (i < 299 ? 100 : 89)), kre: series(50),
    spx: series(100), tnx: series(4),
  };
  const g = C.creditGauge(calm);
  assert.strictEqual(g.triggered, 0);
  assert.strictEqual(g.zone, "cracks"); // CCC 13.6 ≥ 13 → alarm、BIZD −11% → warn
  assert.deepStrictEqual(g.cracks.map((k) => k.key), ["ccc", "bizd"]);
  assert.strictEqual(g.metrics.hy.trigger, true);
  assert.strictEqual(g.metrics.ccc.trigger, false);

  const quiet = { ...calm, ccc: series(8), bizd: series(50) };
  assert.strictEqual(C.creditGauge(quiet).zone, "calm");

  const one = { ...calm, hy: series(5.2) };
  assert.strictEqual(C.creditGauge(one).zone, "alert");

  const two = { ...calm, hy: series(5.2), stlfsi: series(0.3) };
  const g2 = C.creditGauge(two);
  assert.strictEqual(g2.triggered, 2);
  assert.strictEqual(g2.zone, "contagion");
  for (const z of ["calm", "cracks", "alert", "contagion"]) assert.ok(C.CREDIT_ZONES[z].label && C.CREDIT_ZONES[z].action, z);
});

test("creditGauge：缺的資料不算觸發、也不讓整張卡壞掉", () => {
  const g = C.creditGauge({ hy: series(3), ig: [], stlfsi: undefined });
  assert.strictEqual(g.metrics.ig, null);
  assert.strictEqual(g.metrics.stlfsi, null);
  assert.strictEqual(g.zone, "calm");
  assert.strictEqual(C.creditGauge({}), null);
});
