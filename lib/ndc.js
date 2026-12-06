/*
  國發會景氣對策信號 (景氣燈號) — 純函式，不碰網路 / 檔案
  =====================================================
  資料：政府資料開放平臺「景氣指標及燈號」(data.gov.tw 6099) zip 裡的 景氣指標與燈號.csv，
  每月一筆 (YYYYMM)，「景氣對策信號綜合分數」9–45 分。M 月的分數在 M+1 月 27 日左右公布。

  燈號：藍 9–16 · 黃藍 17–22 · 綠 23–31 · 黃紅 32–37 · 紅 38–45
  1982 年以來連續紅燈超過 4 個月只有兩次：2021/2–10 (9 顆) 和 2025/12 起 (10 顆)。
  兩次都是亮紅燈之後股市又漲了 10–11 個月才見頂 — 燈號是同時指標，單獨用來減碼太早。
  所以只跟「維持率長期過熱」一起判斷台股過熱 (lib/regime.js twOverheatWeeks)。
*/

const LIGHTS = {
  blue:       { label: "藍燈",   min: 9,  color: "#3b82f6" },
  yellowBlue: { label: "黃藍燈", min: 17, color: "#22d3ee" },
  green:      { label: "綠燈",   min: 23, color: "#22c55e" },
  yellowRed:  { label: "黃紅燈", min: 32, color: "#f59e0b" },
  red:        { label: "紅燈",   min: 38, color: "#ef4444" },
};
const RED_MIN = LIGHTS.red.min;

function lightOf(score) {
  if (score >= RED_MIN) return "red";
  if (score >= LIGHTS.yellowRed.min) return "yellowRed";
  if (score >= LIGHTS.green.min) return "green";
  if (score >= LIGHTS.yellowBlue.min) return "yellowBlue";
  return "blue";
}

function parseNdcCsv(text) {
  const lines = String(text).replace(/^﻿/, "").trim().split(/\r?\n/).map((l) => l.replace(/"/g, "").split(","));
  const head = lines.shift() || [];
  const col = head.findIndex((h) => /景氣對策信號綜合分數/.test(h));
  if (col < 0) throw new Error("國發會 CSV 表頭變了");
  return lines
    .filter((c) => /^\d{6}$/.test(c[0]) && /^\d+(\.\d+)?$/.test(c[col]))
    .map((c) => {
      const score = Math.round(Number(c[col]));
      return { month: `${c[0].slice(0, 4)}-${c[0].slice(4)}`, score, light: lightOf(score) };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
}

// M 月的燈號約在 M+1 月 27 日公布；保守當作 M+2 月 1 日起才拿得到 (回測不偷看未來)
function availableFrom(month) {
  let y = +month.slice(0, 4), m = +month.slice(5) + 2;
  if (m > 12) { y++; m -= 12; }
  return `${y}-${String(m).padStart(2, "0")}-01`;
}

function streakEndingAt(series, j) {
  let n = 0;
  for (let k = j; k >= 0 && series[k].score >= RED_MIN; k--) n++;
  return n;
}

// date (YYYY-MM-DD) 當時已公布的最新月份往回數，連續幾顆紅燈
function redStreakAt(series, date) {
  let j = -1;
  for (let k = 0; k < series.length && availableFrom(series[k].month) <= date; k++) j = k;
  return j < 0 ? 0 : streakEndingAt(series, j);
}

function ndcGauge(series) {
  if (!series?.length) return null;
  const j = series.length - 1;
  const cur = series[j];
  return { month: cur.month, score: cur.score, light: cur.light, redStreak: streakEndingAt(series, j) };
}

module.exports = { LIGHTS, lightOf, parseNdcCsv, availableFrom, redStreakAt, ndcGauge };
