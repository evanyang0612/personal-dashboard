#!/usr/bin/env node
/*
  台股融資餘額每日序列 → public/data/margin.json (dashboard 的「融資去槓桿」卡片讀它)
  ==========================================================================
  資料：證交所 MI_MARGN「融資金額(仟元)」今日餘額。證交所約晚上 9 點後才公布當天資料，
  所以早上 07:15 跑 (scripts/sentiment.js 會呼叫) 拿到的是前一個交易日。
  同一支 API (selectType=ALL) 也順便存正 2 ETF 融資張數 → margin.json 的 lev 欄位，
  再配上 MI_INDEX 全部收盤價算大盤融資維持率 → margin.json 的 maint 欄位；
  同一份 MI_INDEX 也有成交值與漲跌家數 → margin.json 的 market 欄位 (成交量卡片)。

  第一次執行往回補 100 個日曆天 (≈ 65 個交易日，夠算 8 週變化與 60 日高點)；
  之後只補缺的日子。單獨執行：node scripts/margin.js
  補更長的維持率歷史：node scripts/margin.js --days 600
*/

const fs = require("fs");
const path = require("path");
const G = require("../lib/margin");
const V = require("../lib/volume");

const OUT_FILE = path.join(__dirname, "..", "public", "data", "margin.json");
const BACKFILL_DAYS = 100;
const KEEP_MAINT = 450; // 維持率留久一點 (卡片看一年高低點)
const UA = "Mozilla/5.0 (stock-dashboard personal sentiment script)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ymdTaipei = (d) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).replace(/-/g, "");

// selectType=ALL：一次拿到大盤融資金額 + 個股融資 (含正 2 ETF)
async function twse(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`TWSE HTTP ${r.status}`);
  return r.json();
}

async function marginOn(ymd) {
  const j = await twse(`https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${ymd}&selectType=ALL&response=json`);
  return G.parseMarginAll(j, ymd); // 假日 / 還沒公布 → { margin: null, lev: null }
}

// 每日收盤行情 (全部)：個股收盤價 + 大盤成交值 + 漲跌家數
async function indexOn(ymd) {
  return twse(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${ymd}&type=ALLBUT0999&response=json`);
}

async function updateMargin({ log = console.log, days = BACKFILL_DAYS } = {}) {
  let file = { series: [] };
  try { file = JSON.parse(fs.readFileSync(OUT_FILE, "utf8")); } catch {}
  const levOld = file.lev?.series || [];
  const have = new Set((file.series || []).map((p) => p.date));
  const haveLev = new Set(levOld.map((p) => p.date));
  const maintOld = file.maint?.series || [];
  const haveMaint = new Set(maintOld.map((p) => p.date));
  const mktOld = file.market?.series || [];
  const haveMkt = new Set(mktOld.map((p) => p.date));
  const lastOf = (s) => (s.length ? s[s.length - 1].date : null);
  const ymdDate = (ymd) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6)));

  // 從兩條序列中「比較舊的那條」的最後一天往後補；正 2 序列是後來加的，第一次會回補 BACKFILL_DAYS
  const today = new Date();
  const lasts = [lastOf(file.series || []), lastOf(levOld), lastOf(maintOld), lastOf(mktOld)];
  const backfill = new Date(today.getTime() - days * 864e5);
  let start = lasts.every(Boolean) ? new Date(ymdDate(lasts.sort()[0]).getTime() + 864e5) : backfill;
  if (days !== BACKFILL_DAYS && backfill < start) start = backfill; // --days 明確要求往回補
  const got = [], gotLev = [], gotMaint = [], gotMkt = [];
  for (let d = start; d <= today; d = new Date(d.getTime() + 864e5)) {
    const ymd = ymdTaipei(d);
    const dow = ymdDate(ymd).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const known = have.has(ymd) && haveLev.has(ymd); // 已知的交易日
    const needMaint = !haveMaint.has(ymd), needMkt = !haveMkt.has(ymd);
    if (known && !needMaint && !needMkt) continue;
    let margin = null, units = null;
    if (!known || needMaint) {
      const r = await marginOn(ymd);
      await sleep(800); // 證交所有頻率限制
      ({ margin, units } = r);
      if (margin) got.push(margin);
      if (r.lev) gotLev.push(r.lev);
    }
    if (!known && !margin) continue; // 假日或融資還沒公布 → 下次再補
    const j = await indexOn(ymd);
    await sleep(800);
    if (needMaint && margin) {
      const prices = G.parseClosePrices(j);
      const m = prices && G.maintenanceRatio({ date: ymd, loanThousand: margin.value, units, prices });
      if (m) gotMaint.push(m);
    }
    if (needMkt) {
      const mk = V.parseMarketDay(j, ymd);
      if (mk) gotMkt.push(mk);
    }
  }

  const series = G.mergeSeries(file.series, got);
  const levSeries = G.mergeSeries(levOld, gotLev);
  const maintSeries = G.mergeSeries(maintOld, gotMaint, KEEP_MAINT);
  const mktSeries = G.mergeSeries(mktOld, gotMkt, KEEP_MAINT);
  const out = {
    updatedAt: new Date().toISOString(), unit: "仟元", series, gauge: G.marginGauge(series),
    lev: { unit: "張", etfs: G.LEV_ETFS, series: levSeries, gauge: G.levGauge(levSeries) },
    maint: { series: maintSeries, gauge: G.maintGauge(maintSeries) },
    market: { unit: "億", series: mktSeries, gauge: V.volumeGauge(mktSeries) },
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(out) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);
  const g = out.gauge;
  log(`融資：新增 ${got.length} 天，共 ${series.length} 天` + (g
    ? ` · ${g.date} ${(g.value / 1e5).toFixed(0)} 億 · 4 週 ${(g.ch4w * 100).toFixed(1)}% · 8 週 ${g.ch8w == null ? "—" : (g.ch8w * 100).toFixed(1) + "%"} · ${G.STAGES[g.stage].label}`
    : ""));
  const lg = out.lev.gauge;
  if (lg) log(`正2融資：${lg.date} ${lg.total.toLocaleString()} 張 · 5 日 ${(lg.ch5d * 100).toFixed(1)}% · 距高點 ${(lg.fromPeak * 100).toFixed(1)}% · ${G.LEV_STAGES[lg.stage].label}`);
  const mg = out.maint.gauge;
  if (mg) log(`融資維持率：新增 ${gotMaint.length} 天 · ${mg.date} ${(mg.ratio * 100).toFixed(1)}% · ${G.MAINT_ZONES[mg.zone].label}`);
  const vg = out.market.gauge;
  if (vg) log(`成交量：新增 ${gotMkt.length} 天 · ${vg.date} ${Math.round(vg.value).toLocaleString()} 億 (${vg.ratio.toFixed(2)}× 20 日均) · 漲 ${vg.breadth.up} / 跌 ${vg.breadth.down}（跌停 ${vg.breadth.limitDown}）· ${V.PV[vg.pv].label}`);
  return out;
}

module.exports = { updateMargin };

if (require.main === module) {
  const i = process.argv.indexOf("--days");
  updateMargin(i > 0 ? { days: Number(process.argv[i + 1]) } : {}).catch((e) => { console.error(e); process.exit(1); });
}
