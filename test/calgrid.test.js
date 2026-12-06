/*
  public/calgrid.js — 📅 行程頁的日曆排版 (週檢視 / 月檢視)：日期格、跨天全天行程、重疊行程分欄
*/
const test = require("node:test");
const assert = require("node:assert");
const G = require("../public/calgrid.js");

test("addDays / weekStart：週日開頭，跨月跨年", () => {
  assert.strictEqual(G.addDays("2026-11-30", 1), "2026-12-01");
  assert.strictEqual(G.addDays("2027-01-01", -1), "2026-12-31");
  assert.strictEqual(G.weekStart("2026-11-30"), "2026-11-29"); // 11/30 是週一
  assert.strictEqual(G.weekStart("2026-11-29"), "2026-11-29");
});

test("monthGrid：從那個月 1 號所在週的週日開始，6 週 42 格", () => {
  const g = G.monthGrid("2026-11-15");
  assert.strictEqual(g.length, 42);
  assert.strictEqual(g[0], "2026-11-01"); // 2026/11/1 是週日
  assert.strictEqual(g[41], "2026-12-12");
  assert.strictEqual(G.monthGrid("2026-12-03")[0], "2026-11-29");
});

test("eventOnDay：全天行程看 startDate ~ endDate (不含)；有時間的看 day", () => {
  const trip = { allDay: true, startDate: "2026-12-01", endDate: "2026-12-04", day: "2026-12-01" };
  assert.ok(G.eventOnDay(trip, "2026-12-01") && G.eventOnDay(trip, "2026-12-03"));
  assert.ok(!G.eventOnDay(trip, "2026-12-04"));
  const mtg = { allDay: false, day: "2026-12-02" };
  assert.ok(G.eventOnDay(mtg, "2026-12-02") && !G.eventOnDay(mtg, "2026-12-03"));
});

test("layoutDay：重疊的行程分欄並排，不重疊的各佔整欄；位置用分鐘算", () => {
  const H = 3600000, base = Date.UTC(2026, 11, 1, 0, 0) - 9 * H; // 12/1 00:00 JST
  const ev = (h1, h2, title) => ({ title, allDay: false, start: base + h1 * H, end: base + h2 * H });
  const out = G.layoutDay([ev(10, 11, "A"), ev(10.5, 12, "B"), ev(13, 14, "C")], base);
  const by = Object.fromEntries(out.map((x) => [x.e.title, x]));
  assert.deepStrictEqual([by.A.col, by.A.cols, by.B.col, by.B.cols], [0, 2, 1, 2]);
  assert.deepStrictEqual([by.C.col, by.C.cols], [0, 1]);
  assert.strictEqual(by.A.top, 600);
  assert.strictEqual(by.A.height, 60);
  assert.strictEqual(by.B.height, 90);
});

test("layoutDay：太短的行程至少 20 分鐘高；跨到隔天的截在當天 24:00", () => {
  const H = 3600000, base = Date.UTC(2026, 11, 1, 0, 0) - 9 * H;
  const out = G.layoutDay([
    { title: "短", allDay: false, start: base + 9 * H, end: base + 9 * H + 5 * 60000 },
    { title: "夜", allDay: false, start: base + 23 * H, end: base + 26 * H },
  ], base);
  assert.strictEqual(out[0].height, 20);
  assert.strictEqual(out[1].top + out[1].height, 1440);
});

test("hourRange：預設 8–20，有更早或更晚的行程就撐開", () => {
  const H = 3600000, base = 0;
  assert.deepStrictEqual(G.hourRange([], base), [8, 20]);
  assert.deepStrictEqual(G.hourRange([{ start: 6.5 * H, end: 7 * H }], base), [6, 20]);
  assert.deepStrictEqual(G.hourRange([{ start: 21 * H, end: 22.5 * H }], base), [8, 23]);
});
