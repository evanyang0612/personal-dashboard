/*
  lib/volume.js — 台股 (上市) 成交量、價量關係與漲跌家數
  資料：證交所 MI_INDEX type=ALLBUT0999 (融資維持率本來就抓這份)。
  價量判斷是經驗值、沒有回測：成交值對 20 日均量 ≥1.3× 算爆量、<1 算量縮。
*/
const test = require("node:test");
const assert = require("node:assert");
const V = require("../lib/volume");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

const mi = ({ close = "38,426.89", sign = "-", pts = "1,768.02", pct = "-4.40", total = "942,988,976,493", up = "67(1)", down = "993(128)", flat = "25" } = {}) => ({
  stat: "OK",
  tables: [
    { title: "價格指數(臺灣證券交易所)", fields: ["指數", "收盤指數", "漲跌(+/-)", "漲跌點數", "漲跌百分比(%)", "特殊處理註記"],
      data: [["寶島股價指數", "1", "+", "1", "1", ""], ["發行量加權股價指數", close, `<p style ='color:green'>${sign}</p>`, pts, pct, ""]] },
    { title: "大盤統計資訊", fields: ["成交統計", "成交金額(元)", "成交股數(股)", "成交筆數"],
      data: [["1.一般股票", "789,338,669,063", "1", "1"], ["總計(1~15)", total, "1", "1"]] },
    { title: "漲跌證券數合計", fields: ["類型", "整體市場", "股票"],
      data: [["上漲(漲停)", "2,177(16)", up], ["下跌(跌停)", "9,993(431)", down], ["持平", "426", flat]] },
  ],
});

test("parseMarketDay：加權收盤與漲跌幅、總成交值 (億)、股票的漲跌家數與漲跌停", () => {
  assert.deepStrictEqual(V.parseMarketDay(mi(), "20261119"), {
    date: "20261119", close: 38426.89, chgPct: -0.044, value: 9429.9,
    up: 67, limitUp: 1, down: 993, limitDown: 128, flat: 25,
  });
  assert.strictEqual(V.parseMarketDay(mi({ sign: "+", pct: "2.10" }), "x").chgPct, 0.021);
  assert.strictEqual(V.parseMarketDay({ stat: "很抱歉，沒有符合條件的資料!" }, "x"), null);
});

// n 天，成交值 v(i)、漲跌 c(i)
const days = (n, v, c = () => 0.01, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({
  date: String(20260000 + i), close: 100, chgPct: c(i), value: v(i), up: 500, down: 400, limitUp: 0, limitDown: 0, flat: 10, ...extra(i),
}));

test("volumeGauge：今天對前 20 日均量的倍數、近 20 日上漲日 vs 下跌日均量", () => {
  // 前 20 天：漲的日子 1200、跌的日子 800 (交替)；今天 1500 下跌
  const s = days(21, (i) => (i === 20 ? 1500 : i % 2 ? 800 : 1200), (i) => (i === 20 ? -0.03 : i % 2 ? -0.01 : 0.01));
  const g = V.volumeGauge(s);
  near(g.avg20, 1000);
  near(g.ratio, 1.5);
  // 近 20 日 (第 1–20 天，含今天)：上漲日 9 天均 1200、下跌日 11 天 (10×800 + 1500)/11
  near(g.upDownVol, 1200 / ((10 * 800 + 1500) / 11));
  assert.strictEqual(g.value, 1500);
  assert.strictEqual(V.volumeGauge(days(20, () => 1)), null);
});

test("volumeGauge 價量：爆量下殺 / 量縮下跌 / 價漲量增 / 價漲量縮 / 中性", () => {
  const pv = (ratio, chg) => V.volumeGauge(days(21, (i) => (i === 20 ? 1000 * ratio : 1000), (i) => (i === 20 ? chg : 0.001))).pv;
  assert.strictEqual(pv(1.4, -0.02), "panic");
  assert.strictEqual(pv(0.8, -0.02), "quietDown");
  assert.strictEqual(pv(1.3, 0.02), "thrust");
  assert.strictEqual(pv(0.8, 0.02), "weakRally");
  assert.strictEqual(pv(1.1, 0.002), "neutral");
  for (const k of ["panic", "quietDown", "thrust", "weakRally", "neutral"]) assert.ok(V.PV[k].label && V.PV[k].action, k);
});

test("volumeGauge 廣度：今天漲跌家數、跌停 5 日平均、近 10 日上漲家數多於下跌的天數", () => {
  const s = days(21, () => 1000, () => 0.01, (i) => ({ limitDown: i >= 16 ? 100 : 0, up: i >= 13 ? 600 : 300, down: 400 }));
  const g = V.volumeGauge(s);
  assert.strictEqual(g.breadth.up, 600);
  assert.strictEqual(g.breadth.down, 400);
  near(g.breadth.limitDown5, 100);
  assert.strictEqual(g.breadth.upDays10, 8); // 第 13–20 天
});
