#!/usr/bin/env node
/*
  國發會景氣燈號 → public/data/ndc.json (dashboard「景氣燈號」卡片 + 台股過熱判斷)
  ============================================================================
  每月 27 日左右公布上個月的分數。每天 07:15 跟著 scripts/sentiment.js 跑一次。
  下載網址從 data.gov.tw 資料集 6099 的 API 取 (國發會的檔案連結會換)。
  同時算台股「過熱」：維持率長期過熱 (data/maint-history.json + margin.json 日資料)
  且 連續紅燈 ≥3 顆 — 判斷在 lib/regime.js twOverheatWeeks。
  單獨執行：node scripts/ndc.js
*/

const fs = require("fs");
const path = require("path");
const N = require("../lib/ndc");
// 台股過熱判斷 (維持率長期過熱 且 連續紅燈) 在私人模組 private/lib/regime.js；開源版沒有 → 只有燈號
const R = require("../lib/private").load("lib/regime.js");
const { readZipEntry } = require("../lib/finra");

const DATASET = "https://data.gov.tw/api/v2/rest/dataset/6099";
const OUT_FILE = path.join(__dirname, "..", "public", "data", "ndc.json");
const UA = "Mozilla/5.0 (stock-dashboard personal research script)";
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r;
}

async function zipUrl() {
  const j = await (await get(DATASET)).json();
  const d = (j.result || j).distribution || [];
  const u = d.map((x) => x.resourceDownloadUrl).find((x) => /\.zip|Download\.ashx/i.test(x || ""));
  if (!u) throw new Error("data.gov.tw 找不到景氣指標 zip");
  return u;
}

async function twiiWeekly() {
  const j = await (await get("https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?range=2y&interval=1wk")).json();
  const r = j.chart.result[0];
  return r.timestamp.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: r.indicators.quote[0].close[i] })).filter((x) => x.close != null);
}

async function updateNdc({ log = console.log } = {}) {
  const buf = Buffer.from(await (await get(await zipUrl())).arrayBuffer());
  const csv = readZipEntry(buf, "景氣指標與燈號.csv");
  if (!csv) throw new Error("zip 裡沒有 景氣指標與燈號.csv");
  const series = N.parseNdcCsv(csv);
  const gauge = N.ndcGauge(series);
  if (!gauge) throw new Error("國發會資料是空的");

  // 台股過熱：週線 + 維持率 (歷史週資料，再用最近的日資料補)
  let overheat = null;
  if (R) try {
    const weeks = await twiiWeekly();
    const hist = readJson(path.join(__dirname, "..", "data", "maint-history.json"))?.series || [];
    const daily = readJson(path.join(__dirname, "..", "public", "data", "margin.json"))?.maint?.series || [];
    const byDate = new Map([...hist, ...daily].map((p) => [p.date, p]));
    const rows = R.twOverheatWeeks(weeks, [...byDate.values()], (d) => N.redStreakAt(series, d));
    const cur = rows[rows.length - 1];
    overheat = {
      date: cur.date, maint: cur.maint, maintWeeks: cur.maintWeeks, maintHot: cur.maintHot,
      redStreak: cur.redStreak, hot: cur.hot,
      rule: { maintMin: R.MAINT_HOT, window: R.MAINT_WINDOW, need: R.MAINT_NEED, redNeed: R.RED_NEED },
      history: rows.slice(-52).map((r) => ({ date: r.date, maint: r.maint, maintWeeks: r.maintWeeks, redStreak: r.redStreak, hot: r.hot })),
    };
  } catch (e) { log(`台股過熱判斷失敗：${e.message}`); }

  const out = { updatedAt: new Date().toISOString(), series: series.slice(-36), gauge, overheat };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(out) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);
  log(`景氣燈號：${gauge.month} ${gauge.score} 分 ${N.LIGHTS[gauge.light].label} · 連續紅燈 ${gauge.redStreak} 顆` +
    (overheat ? ` · 維持率近 ${R.MAINT_WINDOW} 週 ${overheat.maintWeeks} 週 ≥${R.MAINT_HOT * 100}% → ${overheat.hot ? "過熱" : "未過熱"}` : ""));
  return out;
}

module.exports = { updateNdc };

if (require.main === module) {
  updateNdc().catch((e) => { console.error(e); process.exit(1); });
}
