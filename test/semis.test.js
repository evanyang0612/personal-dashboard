/*
  lib/semis.js 的單元測試 — node --test test/*.test.js
  美股半導體 (SOXX) 抄底儀表：距高點跌幅、距 150 日線 (≈30 週線) 乖離、三批買點。
  門檻來自 SOXX 2012–2026 每次跌 ≥20% 的谷底：跌幅 −20%~−46%、乖離 −11%~−28%。
    第 1 批：乖離 ≤ −18% 或 跌幅 ≤ −38%
    第 2 批：乖離 ≤ −24% 或 跌幅 ≤ −45%
    第 3 批：止跌確認 (站上 MA20 + MA20 翻揚 + 60 日低點已過 10 個交易日)
*/

const test = require("node:test");
const assert = require("node:assert");

const S = require("../lib/semis");

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const ser = (closes) => closes.map((close, i) => ({ date: String(20250000 + i), close }));
const flat = (n, v) => Array(n).fill(v);
// 從 from 線性走到 to，共 n 天 (不含 from)
const ramp = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);

// ── 股票分割：Yahoo 有時只還原了一部分歷史 (2026/11/05 SOXX 1 拆 3，11/02–11/04 沒還原) ──
test("fixSplits：分割前還沒還原的尾段除以拆分比例", () => {
  const s = ser([170, 171, 157, 453.6, 465, 450.4, 131.9]);
  const out = S.fixSplits(s, [{ date: s[6].date, ratio: 3 }]);
  assert.deepStrictEqual(out.map((p) => Math.round(p.close * 100) / 100), [170, 171, 157, 151.2, 155, 150.13, 131.9]);
});

test("fixSplits：整段都沒還原 → 分割前全部除以比例", () => {
  const s = ser([450, 460, 455, 140]);
  const out = S.fixSplits(s, [{ date: s[3].date, ratio: 3 }]);
  assert.deepStrictEqual(out.map((p) => Math.round(p.close * 100) / 100), [150, 153.33, 151.67, 140]);
});

test("fixSplits：已經全部還原 → 不動 (分割當天大跌 12% 也不能誤判)", () => {
  const s = ser([150, 153, 150, 132]);
  assert.deepStrictEqual(S.fixSplits(s, [{ date: s[3].date, ratio: 3 }]), s);
});

test("fixSplits：沒有分割事件 → 原樣", () => {
  const s = ser([1, 2, 3]);
  assert.deepStrictEqual(S.fixSplits(s, []), s);
});

test("checkSeries：還原後還有單日 ±35% 以上的跳動 → 丟錯 (寧可不更新也不要錯的卡片)", () => {
  assert.throws(() => S.checkSeries(ser([150, 155, 450, 451])), /跳動/);
  assert.doesNotThrow(() => S.checkSeries(ser([150, 155, 132, 140])));
});

test("semiGauge：資料不足 150 天回傳 null", () => {
  assert.strictEqual(S.semiGauge(ser(flat(149, 100))), null);
});

test("semiGauge：距高點跌幅、高點日期、150 日線乖離", () => {
  const c = [...flat(150, 100), 200, ...flat(9, 150)];
  const g = S.semiGauge(ser(c));
  assert.strictEqual(g.peak.date, String(20250000 + 150));
  assert.strictEqual(g.peak.close, 200);
  near(g.drawdown, 150 / 200 - 1);
  const ma150 = c.slice(-150).reduce((a, b) => a + b, 0) / 150;
  near(g.ma150, ma150);
  near(g.dev150, 150 / ma150 - 1);
});

test("stage：跌幅 > −10% → normal", () => {
  assert.strictEqual(S.semiGauge(ser([...flat(150, 100), 95])).stage, "normal");
});

test("stage：跌幅 −10%~−20% → correction", () => {
  assert.strictEqual(S.semiGauge(ser([...flat(150, 100), 85])).stage, "correction");
});

test("stage：跌幅 ≤ −20% 但還沒到第 1 批 → bear", () => {
  // 慢慢跌 → 150 日線跟著下來，乖離不夠深
  const g = S.semiGauge(ser([...flat(150, 100), ...ramp(100, 70, 150)]));
  assert.strictEqual(g.stage, "bear");
  assert.strictEqual(g.tranches[0].hit, null);
});

test("第 1 批：乖離 ≤ −18% 觸發，記下第一次觸發日期", () => {
  // 150 天 100 → 第 151 天直接跌到 80：乖離 ≈ 80/99.87−1 ≈ −19.9%
  const g = S.semiGauge(ser([...flat(150, 100), 80]));
  assert.strictEqual(g.tranches[0].hit.date, String(20250000 + 150));
  assert.strictEqual(g.stage, "tranche1");
});

test("第 1 批：跌幅 ≤ −38% 也觸發 (即使乖離不夠深)", () => {
  const g = S.semiGauge(ser([...flat(150, 100), ...ramp(100, 61, 300)]));
  assert.ok(g.dev150 > -0.18, `dev150=${g.dev150}`);
  assert.ok(g.tranches[0].hit);
});

test("觸發過的批次會保留，價格反彈後仍顯示已觸發", () => {
  const g = S.semiGauge(ser([...flat(150, 100), 80, ...flat(3, 90)]));
  assert.ok(g.tranches[0].hit);
  assert.strictEqual(g.tranches[0].hit.date, String(20250000 + 150));
});

test("新高之後重新計算：之前的觸發不算", () => {
  const g = S.semiGauge(ser([...flat(150, 100), 80, 120, 115]));
  assert.strictEqual(g.peak.close, 120);
  assert.strictEqual(g.tranches[0].hit, null);
});

test("第 2 批：乖離 ≤ −24% → stage tranche2", () => {
  const g = S.semiGauge(ser([...flat(150, 100), 74]));
  assert.ok(g.tranches[0].hit && g.tranches[1].hit);
  assert.strictEqual(g.stage, "tranche2");
});

test("參考價：第 1 批 = max(150 日線×0.82, 高點×0.62)，已觸發仍給出", () => {
  const c = [...flat(150, 100), 95];
  const g = S.semiGauge(ser(c));
  near(g.tranches[0].price, Math.max(g.ma150 * 0.82, 100 * 0.62));
  near(g.tranches[1].price, Math.max(g.ma150 * 0.76, 100 * 0.55));
  near(g.tranches[0].gap, g.tranches[0].price / 95 - 1);
});

test("第 3 批止跌確認：深跌後站上 MA20、MA20 翻揚、60 日低點已過 ≥10 天", () => {
  // 跌到 70 (第 1、2 批都觸發)，之後 30 天慢慢爬回 82
  const g = S.semiGauge(ser([...flat(150, 100), 70, ...ramp(70, 82, 30)]));
  assert.ok(g.confirm.aboveMa20 && g.confirm.ma20Rising && g.confirm.lowAged);
  assert.ok(g.tranches[2].hit);
  assert.strictEqual(g.stage, "confirmed");
});

test("第 3 批：還在破底就不確認", () => {
  const g = S.semiGauge(ser([...flat(150, 100), ...ramp(100, 70, 40)]));
  assert.strictEqual(g.confirm.lowAged, false);
  assert.strictEqual(g.tranches[2].hit, null);
});

test("第 3 批：確認後又跌破那次的低點 → 確認作廢 (空頭反彈失敗)", () => {
  // 跌到 75 → 反彈到 85 (會先確認) → 再破底到 70
  const c = [...flat(150, 100), 75, ...ramp(75, 85, 30), ...ramp(85, 70, 15)];
  const g = S.semiGauge(ser(c));
  assert.strictEqual(g.tranches[2].hit, null);
  assert.notStrictEqual(g.stage, "confirmed");
});

test("第 3 批：作廢後再次止跌 → 用新的日期重新確認", () => {
  const c = [...flat(150, 100), 75, ...ramp(75, 85, 30), ...ramp(85, 70, 15), ...ramp(70, 80, 30)];
  const g = S.semiGauge(ser(c));
  assert.ok(g.tranches[2].hit);
  assert.ok(Number(g.tranches[2].hit.date) > 20250000 + 150 + 1 + 30 + 15, `hit=${g.tranches[2].hit.date}`);
});

test("第 3 批：跌幅沒到 −20% 的小回檔反彈不算確認", () => {
  const g = S.semiGauge(ser([...flat(150, 100), 88, ...ramp(88, 95, 30)]));
  assert.strictEqual(g.tranches[2].hit, null);
});
