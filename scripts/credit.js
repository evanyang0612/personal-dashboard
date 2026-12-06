#!/usr/bin/env node
/*
  美國信用壓力 → public/data/credit.json (dashboard 的「美國信用壓力」卡片讀它)
  ============================================================================
  資料：
    FRED (不用 API key 的 fredgraph.csv)：
      BAMLH0A0HYM2 高收益債利差 · BAMLC0A0CM 投資級債利差 · BAMLH0A3HYC CCC 級債利差 (ICE，日資料，FRED 只給近 3 年)
      STLFSI4 聖路易金融壓力指數 (週資料)
    Yahoo：^MOVE 公債波動 · BIZD 私募信貸 BDC · KRE 區域銀行 · ^GSPC · ^TNX (10 年債殖利率)
  判斷邏輯在 lib/credit.js。07:15 由 scripts/sentiment.js 呼叫；單獨執行：node scripts/credit.js
  單一來源失敗只少那一項，全部失敗才丟錯 (保留昨天的檔案)。
*/

const fs = require("fs");
const path = require("path");
const C = require("../lib/credit");

const OUT_FILE = path.join(__dirname, "..", "public", "data", "credit.json");
const UA = "Mozilla/5.0 (stock-dashboard personal sentiment script)";

const FRED = { hy: "BAMLH0A0HYM2", ig: "BAMLC0A0CM", ccc: "BAMLH0A3HYC", stlfsi: "STLFSI4" };
const YAHOO = { move: "^MOVE", bizd: "BIZD", kre: "KRE", spx: "^GSPC", tnx: "^TNX" };

const dateNY = (sec) => new Date(sec * 1000).toLocaleDateString("sv-SE", { timeZone: "America/New_York" });

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r;
}

async function fred(id) {
  return C.parseFredCsv(await (await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`)).text());
}

async function yahoo(symbol) {
  const j = await (await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d&events=div`)).json();
  const res = j?.chart?.result?.[0];
  const ts = res?.timestamp || [];
  // 有還原權息價就用 (BIZD 年配息約 10%，用原始收盤價算跌幅會高估一倍)
  const cl = res?.indicators?.adjclose?.[0]?.adjclose || res?.indicators?.quote?.[0]?.close || [];
  return ts.map((t, i) => ({ date: dateNY(t), value: cl[i] })).filter((p) => p.value != null);
}

async function updateCredit({ log = console.log } = {}) {
  const inp = {};
  const failed = [];
  const jobs = [
    ...Object.entries(FRED).map(([k, id]) => [k, () => fred(id)]),
    ...Object.entries(YAHOO).map(([k, s]) => [k, () => yahoo(s)]),
  ];
  await Promise.all(jobs.map(async ([k, fn]) => {
    try { inp[k] = await fn(); } catch (e) { failed.push(`${k}: ${e.message}`); }
  }));
  const gauge = C.creditGauge(inp);
  if (!gauge) throw new Error(`信用資料全部抓不到 (${failed.join("; ")})`);
  const spark = (s) => (s || []).slice(-260).map((p) => ({ date: p.date, value: Math.round(p.value * 100) / 100 }));
  const out = {
    updatedAt: new Date().toISOString(),
    series: { hy: spark(inp.hy), ccc: spark(inp.ccc) },
    gauge,
    failed,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(out) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);
  const m = gauge.metrics, f = (x, d = 2) => (x == null ? "—" : x.value.toFixed(d));
  log(`信用壓力：${C.CREDIT_ZONES[gauge.zone].label} · 觸發 ${gauge.triggered} · 高收益 ${f(m.hy)}% · 投資級 ${f(m.ig)}% · CCC ${f(m.ccc)}% · 壓力指數 ${f(m.stlfsi)} · MOVE ${f(m.move, 0)}` +
    (failed.length ? ` · 缺 ${failed.map((x) => x.split(":")[0]).join(",")}` : ""));
  return out;
}

module.exports = { updateCredit };

if (require.main === module) {
  updateCredit().catch((e) => { console.error(e); process.exit(1); });
}
