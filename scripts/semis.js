#!/usr/bin/env node
/*
  美股半導體 (SOXX) 抄底儀表 → public/data/semis.json (dashboard 的「半導體抄底」卡片讀它)
  ==========================================================================
  資料：Yahoo SOXX 近 2 年日收盤 (用未還原的 close，參考價才對得上下單畫面)。
  07:15 跑 (scripts/sentiment.js 會呼叫) 時美股已收盤。單獨執行：node scripts/semis.js
*/

const fs = require("fs");
const path = require("path");
const G = require("../lib/semis");

const SYMBOL = "SOXX";
const OUT_FILE = path.join(__dirname, "..", "public", "data", "semis.json");
const UA = "Mozilla/5.0 (stock-dashboard personal sentiment script)";
const ymdNY = (sec) => new Date(sec * 1000).toLocaleDateString("sv-SE", { timeZone: "America/New_York" }).replace(/-/g, "");

async function fetchSeries(symbol) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=2y&interval=1d&events=split`, {
    headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Yahoo HTTP ${r.status}`);
  const res = (await r.json())?.chart?.result?.[0];
  const ts = res?.timestamp || [];
  const cl = res?.indicators?.quote?.[0]?.close || [];
  const raw = ts.map((t, i) => ({ date: ymdNY(t), close: cl[i] })).filter((p) => p.close != null);
  // 分割還原 (Yahoo 有時只還原一半)，還原後還有離譜跳動就丟錯，保留昨天的檔案
  const splits = Object.values(res?.events?.splits || {})
    .map((x) => ({ date: ymdNY(x.date), ratio: x.numerator / x.denominator }));
  return G.checkSeries(G.fixSplits(raw, splits));
}

async function updateSemis({ log = console.log } = {}) {
  const series = await fetchSeries(SYMBOL);
  const gauge = G.semiGauge(series);
  if (!gauge) throw new Error(`${SYMBOL} 資料不足 (${series.length} 天)`);
  const out = {
    updatedAt: new Date().toISOString(), symbol: SYMBOL,
    series: series.slice(-120).map((p) => ({ date: p.date, close: Math.round(p.close * 100) / 100 })),
    gauge,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(out) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);
  const g = gauge, pct = (x) => (x * 100).toFixed(1) + "%";
  log(`${SYMBOL}：${g.date} ${g.close.toFixed(2)} · 距高點 ${pct(g.drawdown)} · 150 日線乖離 ${pct(g.dev150)} · ${G.STAGES[g.stage].label}`);
  return out;
}

module.exports = { updateSemis };

if (require.main === module) {
  updateSemis().catch((e) => { console.error(e); process.exit(1); });
}
