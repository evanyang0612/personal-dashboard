/*
  lib/ndc.js 的單元測試 — 國發會景氣對策信號 (燈號)
*/
const test = require("node:test");
const assert = require("node:assert");
const N = require("../lib/ndc");

const CSV = '﻿"Date","領先指標綜合指數","領先指標不含趨勢指數","同時指標綜合指數","同時指標不含趨勢指數","落後指標綜合指數","落後指標不含趨勢指數","景氣對策信號綜合分數","景氣對策信號"\n' +
  '198201,-,-,-,-,-,-,-,-\n' +
  "202506,1,1,1,1,1,1,29,綠\n" +
  "202507,1,1,1,1,1,1,38,紅\n" +
  "202508,1,1,1,1,1,1,40,紅\n" +
  "202509,1,1,1,1,1,1,41,紅\n";

test("parseNdcCsv：讀出月份、分數、燈號，跳過沒有分數的月份", () => {
  const s = N.parseNdcCsv(CSV);
  assert.deepStrictEqual(s[0], { month: "2025-06", score: 29, light: "green" });
  assert.strictEqual(s.length, 4);
  assert.strictEqual(s[3].light, "red");
});

test("lightOf：分數對應五種燈號", () => {
  assert.strictEqual(N.lightOf(16), "blue");
  assert.strictEqual(N.lightOf(17), "yellowBlue");
  assert.strictEqual(N.lightOf(23), "green");
  assert.strictEqual(N.lightOf(32), "yellowRed");
  assert.strictEqual(N.lightOf(38), "red");
});

test("availableFrom：M 月的燈號在 M+1 月底公布，保守當作 M+2 月 1 日起才能用", () => {
  assert.strictEqual(N.availableFrom("2025-09"), "2025-11-01");
  assert.strictEqual(N.availableFrom("2025-11"), "2026-01-01");
});

test("redStreakAt：只算當時已經公布的月份，往回數連續紅燈", () => {
  const s = N.parseNdcCsv(CSV);
  assert.strictEqual(N.redStreakAt(s, "2025-10-15"), 2, "9 月還沒公布 → 7、8 月兩顆");
  assert.strictEqual(N.redStreakAt(s, "2025-11-03"), 3);
  assert.strictEqual(N.redStreakAt(s, "2025-08-20"), 0, "只看得到 6 月綠燈");
  assert.strictEqual(N.redStreakAt(s, "2025-01-01"), 0, "還沒有任何資料");
});

test("ndcGauge：最新一個月、連續紅燈數", () => {
  const g = N.ndcGauge(N.parseNdcCsv(CSV));
  assert.strictEqual(g.month, "2025-09");
  assert.strictEqual(g.score, 41);
  assert.strictEqual(g.light, "red");
  assert.strictEqual(g.redStreak, 3);
});
