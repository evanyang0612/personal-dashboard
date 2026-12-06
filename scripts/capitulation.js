#!/usr/bin/env node
/*
  散戶投降檢查表 → public/data/capitulation.json (dashboard「投降檢查表」卡片讀它)
  ==========================================================================
  資料 (都是證交所，不靠 Yahoo — Yahoo 的 ^TWII 當天成交量常是 0、00631L 會缺天)：
    • MI_5MINS_HIST  加權指數每日開高低收
    • FMTQIK         市場每日成交金額 (算爆量)
    • STOCK_DAY      00631L 每日收盤 (算正 2 追繳線)
  加上 margin.json (scripts/margin.js) 與台股情緒分數。邏輯在 lib/capitulation.js。

  scripts/sentiment.js 每天 07:15 算完情緒後呼叫；單獨執行：node scripts/capitulation.js
  (單獨執行時情緒分數取 sentiment.json 最新一筆)
*/

const fs = require("fs");
const path = require("path");
const C = require("../lib/capitulation");

const ROOT = path.join(__dirname, "..");
const OUT_FILE = path.join(ROOT, "public", "data", "capitulation.json");
const MARGIN_FILE = path.join(ROOT, "public", "data", "margin.json");
const SENTIMENT_FILE = path.join(ROOT, "public", "data", "sentiment.json");
const UA = "Mozilla/5.0 (stock-dashboard personal sentiment script)";
const MONTHS = 3; // 20 日均量需要前一個多月
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const num = (s) => Number(String(s).replace(/,/g, ""));
const rocToYmd = (s) => {
  const [y, m, d] = s.split("/");
  return `${Number(y) + 1911}${m.padStart(2, "0")}${d.padStart(2, "0")}`;
};

async function twse(pathQuery) {
  const r = await fetch(`https://www.twse.com.tw/rwd/zh/${pathQuery}&response=json`, {
    headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`TWSE HTTP ${r.status}`);
  const j = await r.json();
  return j.stat === "OK" ? j.data || [] : [];
}

function monthStarts(n) {
  const out = [], d = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, "0")}01`);
  }
  return out;
}

async function fetchMonths(build, parse) {
  const rows = [];
  for (const ym of monthStarts(MONTHS)) {
    rows.push(...(await twse(build(ym))).map(parse).filter(Boolean));
    await sleep(800);
  }
  return rows;
}

async function updateCapitulation({ log = console.log, sentimentScore } = {}) {
  const bars = await fetchMonths(
    (d) => `TAIEX/MI_5MINS_HIST?date=${d}`,
    (r) => ({ date: rocToYmd(r[0]), open: num(r[1]), high: num(r[2]), low: num(r[3]), close: num(r[4]) }),
  );
  const turnover = await fetchMonths(
    (d) => `afterTrading/FMTQIK?date=${d}`,
    (r) => ({ date: rocToYmd(r[0]), value: num(r[2]) }),
  );
  const levCloses = await fetchMonths(
    (d) => `afterTrading/STOCK_DAY?date=${d}&stockNo=00631L`,
    (r) => (Number.isFinite(num(r[6])) ? { date: rocToYmd(r[0]), close: num(r[6]) } : null),
  );
  if (!bars.length) throw new Error("證交所加權指數沒有資料");

  const margin = JSON.parse(fs.readFileSync(MARGIN_FILE, "utf8"));
  if (sentimentScore == null) {
    try {
      const hist = JSON.parse(fs.readFileSync(SENTIMENT_FILE, "utf8"));
      sentimentScore = hist[hist.length - 1]?.markets?.TW?.final?.score ?? null;
    } catch {}
  }

  const index = bars[bars.length - 1];
  const candle = C.candleSignal(bars, turnover);
  const check = C.checklist({ levGauge: margin.lev?.gauge, marginGauge: margin.gauge, sentiment: sentimentScore, candle });
  const lines = C.callLines({ closes: levCloses, lev: margin.lev?.series, indexClose: index.close });

  const out = {
    updatedAt: new Date().toISOString(),
    index: { date: index.date, close: index.close },
    lev: levCloses.length ? levCloses[levCloses.length - 1] : null,
    ...check, candle, callLines: lines,
    assumptions: { loanRatio: 0.6, callMaint: 1.3, levMultiple: 2 },
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(out, null, 2) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);

  const v = C.VERDICTS[check.verdict];
  const lineTxt = lines.map((l) => (l.index ? Math.round(l.index).toLocaleString() : "已破線")).join(" / ");
  log(`投降檢查：${v.icon} ${v.label} · 核心 ${check.core}/3 · K 線 ${candle.status} · 追繳線 ${lineTxt}`);
  return out;
}

function alertText(out) {
  const v = C.VERDICTS[out.verdict];
  const pct = (x) => (x * 100).toFixed(1) + "%";
  const lines = [`<b>${v.icon} 台股散戶${v.label}</b>（核心 ${out.core}/3）`];
  for (const it of out.items) {
    const val = it.value == null ? "—" : typeof it.value === "number" ? (it.key === "sentiment" ? Math.round(it.value) : pct(it.value)) : it.value;
    lines.push(`${it.ok ? "✅" : "❌"} ${it.label}：${val}`);
  }
  lines.push("", `加權 ${Math.round(out.index.close).toLocaleString()}`);
  lines.push(out.verdict === "confirmed"
    ? "止跌已確認 → 可動用第二批子彈。"
    : "投降訊號成立 → 可動用第一批子彈；等爆量長下影線 + 3 日不破低再加第二批。");
  return lines.join("\n");
}

module.exports = { updateCapitulation, alertText };

if (require.main === module) {
  updateCapitulation().catch((e) => { console.error(e); process.exit(1); });
}
