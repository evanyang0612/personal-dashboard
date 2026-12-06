/*
  lib/weather.js — 天氣 (Open-Meteo) + 位置判斷 (平常用家裡，Mac 系統時區換了才換城市；不看 IP，VPN 不影響)
*/
const test = require("node:test");
const assert = require("node:assert");
const W = require("../lib/weather");

const HOME = { name: "熊本", lat: 32.8031, lon: 130.7079, tz: "Asia/Tokyo" };

test("pickLocation：系統時區 (macOS 依 Wi-Fi 定位自動設定，VPN 影響不到) — 跟家裡同時區 → 家裡", () => {
  assert.deepStrictEqual(W.pickLocation(HOME, "Asia/Tokyo"), { ...HOME, auto: false });
  assert.deepStrictEqual(W.pickLocation(HOME, null), { ...HOME, auto: false });
  assert.deepStrictEqual(W.pickLocation(HOME, ""), { ...HOME, auto: false });
});

test("pickLocation：常見時區直接對到城市座標", () => {
  assert.deepStrictEqual(W.pickLocation(HOME, "Asia/Taipei"), { name: "台北", lat: 25.033, lon: 121.565, tz: "Asia/Taipei", auto: true });
  assert.strictEqual(W.pickLocation(HOME, "America/New_York").name, "紐約");
});

test("pickLocation：表裡沒有的時區 → 用時區裡的城市名去查座標 (geocode)", () => {
  assert.deepStrictEqual(W.pickLocation(HOME, "America/Argentina/Buenos_Aires"),
    { name: "Buenos Aires", tz: "America/Argentina/Buenos_Aires", auto: true, geocode: "Buenos Aires" });
  // UTC / Etc 這種不是城市 → 家裡
  assert.deepStrictEqual(W.pickLocation(HOME, "Etc/UTC"), { ...HOME, auto: false });
});

const OM = {
  current: { time: "2026-11-25T16:00", temperature_2m: 15.3, apparent_temperature: 13.9, weather_code: 3 },
  daily: {
    time: ["2026-11-25", "2026-11-26", "2026-11-27"],
    weather_code: [3, 61, 0],
    temperature_2m_max: [18.4, 14.6, 19.2],
    temperature_2m_min: [9.6, 10.1, 7.5],
    precipitation_probability_max: [10, 80, 0],
  },
};

test("summarize：Open-Meteo 回傳 → 現在 + 每天 (四捨五入、天氣代碼轉圖示和中文)", () => {
  const s = W.summarize(OM);
  assert.deepStrictEqual(s.current, { temp: 15, feels: 14, icon: "☁️", text: "陰" });
  assert.deepStrictEqual(s.days[1], { date: "2026-11-26", max: 15, min: 10, pop: 80, icon: "🌧️", text: "雨" });
  assert.strictEqual(s.days.length, 3);
});

test("describe：常見天氣代碼", () => {
  assert.deepStrictEqual(W.describe(0), { icon: "☀️", text: "晴" });
  assert.deepStrictEqual(W.describe(2), { icon: "⛅", text: "晴時多雲" });
  assert.deepStrictEqual(W.describe(45), { icon: "🌫️", text: "霧" });
  assert.deepStrictEqual(W.describe(80), { icon: "🌦️", text: "陣雨" });
  assert.deepStrictEqual(W.describe(71), { icon: "🌨️", text: "雪" });
  assert.deepStrictEqual(W.describe(95), { icon: "⛈️", text: "雷雨" });
  assert.deepStrictEqual(W.describe(999), { icon: "🌡️", text: "—" });
});

test("briefLine：早報一行；降雨 ≥ 50% 提醒帶傘；國外標自動偵測", () => {
  const s = W.summarize(OM);
  assert.strictEqual(W.briefLine(s, { name: "熊本", auto: false }, 0), "☁️ 熊本 陰 10–18°C，降雨 10%");
  assert.strictEqual(W.briefLine(s, { name: "熊本", auto: false }, 1), "🌧️ 熊本 雨 10–15°C，降雨 80%　☂️ 記得帶傘");
  assert.strictEqual(W.briefLine(s, { name: "台北", auto: true }, 0), "☁️ 台北（📍 自動偵測）陰 10–18°C，降雨 10%");
});

// ── 逐小時 / 下雨時段 ──
const hourly = (rows) => ({
  time: rows.map((r) => r[0]), weather_code: rows.map((r) => r[1]), precipitation_probability: rows.map((r) => r[2]),
  precipitation: rows.map((r) => r[3]), temperature_2m: rows.map(() => 15), apparent_temperature: rows.map(() => 14),
  wind_speed_10m: rows.map(() => 10),
});

test("rainWindows：連續有雨的小時合成一段 (開始 = 第一個有雨的整點，放晴 = 第一個沒雨的整點)", () => {
  const h = W.hoursOf(hourly([
    ["2026-11-27T06:00", 3, 20, 0], ["2026-11-27T07:00", 61, 60, 0.4], ["2026-11-27T08:00", 63, 85, 2.1],
    ["2026-11-27T09:00", 61, 70, 0.8], ["2026-11-27T10:00", 3, 30, 0], ["2026-11-27T11:00", 2, 10, 0],
    ["2026-11-27T12:00", 80, 55, 0.3], ["2026-11-27T13:00", 2, 10, 0],
  ]));
  assert.deepStrictEqual(W.rainWindows(h), [
    { start: "2026-11-27T07:00", end: "2026-11-27T10:00", maxPop: 85, mm: 3.3, gaps: false, icon: "🌧️" },
    { start: "2026-11-27T12:00", end: "2026-11-27T13:00", maxPop: 55, mm: 0.3, gaps: false, icon: "🌦️" },
  ]);
});

test("rainWindows：機率高但雨量 0、天氣代碼也不是雨 → 不算；雨量 ≥ 0.1 就算；到最後都沒停 → end null", () => {
  const h = W.hoursOf(hourly([
    ["2026-11-27T06:00", 3, 70, 0], ["2026-11-27T07:00", 3, 40, 0.2], ["2026-11-27T08:00", 61, 60, 1],
  ]));
  assert.deepStrictEqual(W.rainWindows(h), [{ start: "2026-11-27T07:00", end: null, maxPop: 60, mm: 1.2, gaps: false, icon: "🌧️" }]);
});

test("windowText：同一天 / 跨天 / 沒停", () => {
  assert.strictEqual(W.windowText({ start: "2026-11-27T07:00", end: "2026-11-27T19:00", maxPop: 85, mm: 6.2 }, "2026-11-25"),
    "11/27（五）07:00 開始下雨 → 19:00 放晴，最高 85%，約 6 mm");
  assert.strictEqual(W.windowText({ start: "2026-11-25T22:00", end: "2026-11-26T03:00", maxPop: 60, mm: 0.4 }, "2026-11-25"),
    "今天 22:00 開始下雨 → 明天 03:00 放晴，最高 60%，約 0.4 mm");
  assert.strictEqual(W.windowText({ start: "2026-12-01T10:00", end: null, maxPop: 90, mm: 20 }, "2026-11-25"),
    "12/1（二）10:00 開始下雨，預報範圍內還沒停，最高 90%，約 20 mm");
});

test("briefLine：今天有下雨時段就加在後面", () => {
  const s = { days: [{ date: "2026-11-25", icon: "🌧️", text: "雨", min: 9, max: 14, pop: 80 }],
    rain: [{ start: "2026-11-25T09:00", end: "2026-11-25T18:00", maxPop: 80, mm: 5 }, { start: "2026-11-26T09:00", end: null, maxPop: 50, mm: 1 }] };
  assert.strictEqual(W.briefLine(s, { name: "熊本", auto: false }, 0),
    "🌧️ 熊本 雨 9–14°C，降雨 80%　☂️ 記得帶傘（09:00–18:00）");
});

test("rainWindows：中間停不到 2 小時的合成一段 (標 gaps)；停 2 小時以上才算放晴", () => {
  const rows = [];
  const wetAt = new Set([13, 15, 16, 18, 22]);
  for (let hr = 12; hr <= 23; hr++) rows.push([`2026-11-28T${String(hr).padStart(2, "0")}:00`, wetAt.has(hr) ? 61 : 3, wetAt.has(hr) ? 60 : 10, wetAt.has(hr) ? 0.2 : 0]);
  rows.push(["2026-11-29T00:00", 3, 10, 0]);
  const w = W.rainWindows(W.hoursOf(hourly(rows)));
  assert.deepStrictEqual(w.map((x) => [x.start.slice(11, 16), x.end.slice(11, 16), x.gaps]), [["13:00", "19:00", true], ["22:00", "23:00", false]]);
  assert.strictEqual(w[0].mm, 0.8);
  assert.match(W.windowText(w[0], "2026-11-25"), /13:00 開始下雨 → 19:00 放晴（中間偶爾停）/);
});
