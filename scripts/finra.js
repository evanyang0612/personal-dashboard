#!/usr/bin/env node
/*
  美股融資 (FINRA Margin Statistics) 月資料 → public/data/finra.json (dashboard 的「美股融資」卡片讀它)
  ================================================================================
  FINRA 每月中下旬公布上個月底的數字。每天 07:15 跟著 scripts/sentiment.js 跑一次，
  檔案沒變就只是重寫同樣內容。下載連結從頁面抓，抓不到就用已知路徑。
  單獨執行：node scripts/finra.js
*/

const fs = require("fs");
const path = require("path");
const F = require("../lib/finra");

const PAGE = "https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics";
const FALLBACK = "https://www.finra.org/sites/default/files/2021-03/margin-statistics.xlsx";
const OUT_FILE = path.join(__dirname, "..", "public", "data", "finra.json");
const UA = "Mozilla/5.0 (stock-dashboard personal sentiment script)";

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`FINRA HTTP ${r.status}`);
  return r;
}

async function xlsxUrl() {
  try {
    const html = await (await get(PAGE)).text();
    const m = /href="([^"]*margin-statistics[^"]*\.xlsx)"/i.exec(html);
    if (m) return new URL(m[1], PAGE).href;
  } catch {}
  return FALLBACK;
}

async function updateFinra({ log = console.log } = {}) {
  const url = await xlsxUrl();
  const buf = Buffer.from(await (await get(url)).arrayBuffer());
  const sheet = F.readZipEntry(buf, "xl/worksheets/sheet1.xml");
  const sst = F.readZipEntry(buf, "xl/sharedStrings.xml");
  if (!sheet || !sst) throw new Error("FINRA xlsx 結構變了");
  const series = F.parseSheet(sheet, sst);
  const gauge = F.finraGauge(series);
  if (!gauge) throw new Error(`FINRA 資料不足 (${series.length} 個月)`);
  const out = { updatedAt: new Date().toISOString(), unit: "百萬美元", source: url, series: series.slice(-60), gauge, history: F.FINRA_HISTORY };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(out) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);
  log(`FINRA 融資：${gauge.month} $${(gauge.debit / 1e6).toFixed(2)} 兆 · 年增 ${(gauge.yoy * 100).toFixed(1)}% · 12 個月高 ${(gauge.peakYoy.yoy * 100).toFixed(1)}% (${gauge.peakYoy.month}) · ${F.FINRA_ZONES[gauge.zone].label}`);
  return out;
}

module.exports = { updateFinra };

if (require.main === module) {
  updateFinra().catch((e) => { console.error(e); process.exit(1); });
}
