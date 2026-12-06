const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../lib/capitulation");

// ── 追繳線 ────────────────────────────────────────────────────────────────
test("callIndexLevel: buyer at today's close gets called when lev ETF drops 22% ≈ index -11%", () => {
  const lvl = C.callIndexLevel(26.3, 26.3, 40000);
  assert.ok(Math.abs(lvl - 40000 * (1 - 0.22 / 2)) < 1e-6);
});

test("callIndexLevel: buyer already past the call line → null", () => {
  assert.equal(C.callIndexLevel(40, 26.3, 40000), null); // 40*0.78=31.2 > 26.3
});

test("callLines: weights recent margin additions by that day's close", () => {
  const closes = [
    { date: "20261102", close: 34 },
    { date: "20261103", close: 32 },
    { date: "20261104", close: 30 },
    { date: "20261105", close: 28 },
    { date: "20261106", close: 26 },
  ];
  const lev = [
    { date: "20261102", units: { "00631L": 1000 } },
    { date: "20261103", units: { "00631L": 1100 } }, // +100 @32
    { date: "20261104", units: { "00631L": 1050 } }, // -50 ignored
    { date: "20261105", units: { "00631L": 1350 } }, // +300 @28
  ];
  const lines = C.callLines({ closes, lev, indexClose: 40000 });
  const main = lines.find((l) => l.key === "recent");
  assert.ok(Math.abs(main.cost - (100 * 32 + 300 * 28) / 400) < 1e-9);
  assert.ok(Math.abs(main.callPrice - main.cost * 0.78) < 1e-9);
  const today = lines.find((l) => l.key === "today");
  assert.equal(today.cost, 26);
  const prev = lines.find((l) => l.key === "prev");
  assert.equal(prev.cost, 28);
  // 成本越高，追繳點位越高
  assert.ok(main.index > prev.index && prev.index > today.index);
});

test("callLines: no positive margin additions → no 'recent' tier", () => {
  const closes = [{ date: "20261105", close: 28 }, { date: "20261106", close: 26 }];
  const lev = [{ date: "20261104", units: { "00631L": 1000 } }, { date: "20261105", units: { "00631L": 900 } }];
  const lines = C.callLines({ closes, lev, indexClose: 40000 });
  assert.equal(lines.find((l) => l.key === "recent"), undefined);
});

// ── 爆量長下影線 ──────────────────────────────────────────────────────────
function mkBars(n, last) {
  const bars = [], turnover = [];
  for (let i = 0; i < n; i++) {
    const d = String(20261000 + i + 1);
    bars.push({ date: d, open: 100, high: 101, low: 99, close: 100 });
    turnover.push({ date: d, value: 1000 });
  }
  return { bars: bars.concat(last.bars), turnover: turnover.concat(last.turnover) };
}

test("candleSignal: high-volume long lower shadow is detected, pending until 3 days hold", () => {
  const { bars, turnover } = mkBars(20, {
    bars: [{ date: "20261101", open: 98, high: 98.5, low: 90, close: 97 }],
    turnover: [{ date: "20261101", value: 2000 }],
  });
  const s = C.candleSignal(bars, turnover);
  assert.equal(s.signal.date, "20261101");
  assert.equal(s.status, "pending");
  assert.equal(s.daysAfter, 0);
  assert.ok(Math.abs(s.today.volRatio - 2) < 1e-9);
});

test("candleSignal: held after 3 days above the signal low, broken if undercut", () => {
  const base = mkBars(20, {
    bars: [{ date: "20261101", open: 98, high: 98.5, low: 90, close: 97 }],
    turnover: [{ date: "20261101", value: 2000 }],
  });
  const after = (lows) => lows.map((l, i) => ({ date: "2026110" + (i + 2), open: 95, high: 96, low: l, close: 95 }));
  const tv = (k) => Array.from({ length: k }, (_, i) => ({ date: "2026110" + (i + 2), value: 1000 }));
  const held = C.candleSignal(base.bars.concat(after([91, 92, 93])), base.turnover.concat(tv(3)));
  assert.equal(held.status, "held");
  const broken = C.candleSignal(base.bars.concat(after([91, 89.5])), base.turnover.concat(tv(2)));
  assert.equal(broken.status, "broken");
});

test("candleSignal: big volume but close near the low is not a signal", () => {
  const { bars, turnover } = mkBars(20, {
    bars: [{ date: "20261101", open: 98, high: 98.5, low: 90, close: 90.5 }],
    turnover: [{ date: "20261101", value: 3000 }],
  });
  assert.equal(C.candleSignal(bars, turnover).status, "none");
});

test("candleSignal: long shadow on ordinary volume is not a signal", () => {
  const { bars, turnover } = mkBars(20, {
    bars: [{ date: "20261101", open: 98, high: 98.5, low: 90, close: 97 }],
    turnover: [{ date: "20261101", value: 1200 }],
  });
  assert.equal(C.candleSignal(bars, turnover).status, "none");
});

// ── 檢查表 ────────────────────────────────────────────────────────────────
const lev = (fromPeak) => ({ fromPeak, date: "20261105" });
const mg = (fromPeak) => ({ fromPeak, date: "20261105" });

test("checklist: 0 of 3 → none", () => {
  const r = C.checklist({ levGauge: lev(0), marginGauge: mg(-0.09), sentiment: 30, candle: { status: "none" } });
  assert.equal(r.core, 0);
  assert.equal(r.verdict, "none");
  assert.equal(r.items.length, 4);
});

test("checklist: thresholds are inclusive; 2 of 3 → capitulation", () => {
  const r = C.checklist({ levGauge: lev(-0.10), marginGauge: mg(-0.12), sentiment: 40, candle: { status: "pending" } });
  assert.equal(r.core, 2);
  assert.equal(r.verdict, "capitulation");
});

test("checklist: capitulation + held candle → confirmed", () => {
  const r = C.checklist({ levGauge: lev(-0.2), marginGauge: mg(-0.05), sentiment: 8, candle: { status: "held" } });
  assert.equal(r.verdict, "confirmed");
});

test("checklist: 1 of 3 → watch; missing data counts as not met", () => {
  const r = C.checklist({ levGauge: null, marginGauge: mg(-0.13), sentiment: null, candle: null });
  assert.equal(r.core, 1);
  assert.equal(r.verdict, "watch");
  assert.equal(r.items.find((i) => i.key === "lev").ok, false);
});

// ── 推播 ──────────────────────────────────────────────────────────────────
test("alertDecision: alerts on escalation only, re-arms when no core signal", () => {
  assert.deepEqual(C.alertDecision("capitulation", null), { alert: "capitulation", state: "capitulation" });
  assert.deepEqual(C.alertDecision("capitulation", "capitulation"), { alert: null, state: "capitulation" });
  assert.deepEqual(C.alertDecision("confirmed", "capitulation"), { alert: "confirmed", state: "confirmed" });
  assert.deepEqual(C.alertDecision("capitulation", "confirmed"), { alert: null, state: "confirmed" });
  assert.deepEqual(C.alertDecision("watch", "confirmed"), { alert: null, state: "confirmed" });
  assert.deepEqual(C.alertDecision("none", "confirmed"), { alert: null, state: null });
});
