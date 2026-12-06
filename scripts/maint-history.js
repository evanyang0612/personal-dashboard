#!/usr/bin/env node
/*
  台股大盤融資維持率「週線」歷史 → data/maint-history.json
  =====================================================
  給市場狀態判斷 (lib/regime.js) 回測用。public/data/margin.json 只留最近 450 天的
  日資料，不夠回測 2008 / 2011 / 2015 / 2018 / 2020 / 2022 這幾次。

  每週取最後一個交易日 (週五休市就往前找)，算法跟 scripts/margin.js 一樣：
    維持率 = Σ(個股融資張數 × 1000 × 收盤價) ÷ 融資金額 (只算上市)
  每週 2 個請求 (MI_MARGN + MI_INDEX)，證交所有頻率限制，所以慢慢抓、每週寫檔，
  中斷後重跑會從缺的週接著補。

  node scripts/maint-history.js                 # 2007-06 → 今天
  node scripts/maint-history.js --from 2015-01-01
*/

const fs = require("fs");
const path = require("path");
const G = require("../lib/margin");

const OUT = path.join(__dirname, "..", "data", "maint-history.json");
const UA = "Mozilla/5.0 (stock-dashboard personal research script)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const FROM = args.includes("--from") ? args[args.indexOf("--from") + 1] : "2007-06-01";

// 證交所太密集會直接斷線封 IP (2026-11-24 實測：每 1.2 秒一次，約 280 個請求後被封)。
// 被擋時不要硬撞 — 等 5 / 10 / 20 / 40 / 60 分鐘再試，撐過去之後就照常慢慢抓。
const BACKOFF_MIN = [5, 10, 20, 40, 60, 60];
async function twse(url) {
  for (let i = 0; i <= BACKOFF_MIN.length; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return r.json();
    } catch {}
    if (i === BACKOFF_MIN.length) break;
    console.log(`  證交所沒回應，${BACKOFF_MIN[i]} 分鐘後再試 (${new Date().toLocaleTimeString()})`);
    await sleep(BACKOFF_MIN[i] * 60000);
  }
  throw new Error("TWSE unreachable: " + url);
}

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");

async function ratioOn(d) {
  const m = await twse(`https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${d}&selectType=ALL&response=json`);
  await sleep(4000);
  const r = G.parseMarginAll(m, d);
  if (!r.margin) return null; // 休市
  const j = await twse(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${d}&type=ALLBUT0999&response=json`);
  await sleep(4000);
  const prices = G.parseClosePrices(j);
  return prices && G.maintenanceRatio({ date: d, loanThousand: r.margin.value, units: r.units, prices });
}

(async () => {
  let file = { series: [] };
  try { file = JSON.parse(fs.readFileSync(OUT, "utf8")); } catch {}
  const have = new Map(file.series.map((p) => [p.week, p]));
  const save = () => {
    file.series = [...have.values()].sort((a, b) => a.date.localeCompare(b.date));
    file.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT + ".tmp", JSON.stringify(file) + "\n");
    fs.renameSync(OUT + ".tmp", OUT);
  };

  // 從 FROM 之後的第一個週五開始，一週一週往後
  let fri = new Date(FROM + "T00:00:00Z");
  while (fri.getUTCDay() !== 5) fri.setUTCDate(fri.getUTCDate() + 1);
  const now = new Date();
  let added = 0;
  for (; fri <= now; fri.setUTCDate(fri.getUTCDate() + 7)) {
    const week = ymd(fri);
    if (have.has(week)) continue;
    let got = null;
    for (let back = 0; back < 5 && !got; back++) { // 週五休市 → 週四、週三…
      const d = new Date(fri); d.setUTCDate(d.getUTCDate() - back);
      got = await ratioOn(ymd(d));
    }
    if (!got) continue; // 整週休市 (春節)
    have.set(week, { week, ...got });
    added++;
    if (added % 10 === 0) { save(); console.log(`${got.date} ${(got.ratio * 100).toFixed(1)}%  (${have.size} 週)`); }
  }
  save();
  console.log(`done: +${added} 週，共 ${have.size} 週`);
})();
