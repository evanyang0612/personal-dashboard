/*
  lib/ytd.js — YTD 基準價。
  Bug：/api/history 拿「視窗裡今年第一根」當年初價；dashboard 用 range=6mo 抓，
  11 月時視窗從 5 月開始 → 大盤趨勢的「YTD」其實是近半年報酬 (S&P 顯示 −0.15%，實際 +7.4%)。
  正確：去年最後一根收盤；視窗沒涵蓋到去年 → 回傳 null (不要瞎猜)。
*/
const test = require("node:test");
const assert = require("node:assert");
const { ytdBase } = require("../lib/ytd");

const ts = (s) => Date.parse(s + "T00:00:00Z") / 1000;

test("ytdBase：去年最後一個交易日的收盤", () => {
  const t = [ts("2025-12-30"), ts("2025-12-31"), ts("2026-01-02"), ts("2026-11-05")];
  assert.strictEqual(ytdBase(t, [100, 101, 103, 120], 2026), 101);
});

test("ytdBase：視窗從今年中開始 (range=6mo) → null，不能拿 5 月當年初", () => {
  const t = [ts("2026-05-06"), ts("2026-11-05")];
  assert.strictEqual(ytdBase(t, [7000, 7350], 2026), null);
});

test("ytdBase：range=ytd (Yahoo 從 1/2 開始、沒有去年) → 用今年第一根", () => {
  const t = [ts("2026-01-02"), ts("2026-11-05")];
  assert.strictEqual(ytdBase(t, [6858, 7350], 2026, { rangeStartsAtYear: true }), 6858);
});

test("ytdBase：沒資料 → null", () => {
  assert.strictEqual(ytdBase([], [], 2026), null);
});
