const { useState, useCallback, useEffect, useRef } = React;

// ── Formatting helpers ───────────────────────────────────────────────────────
const fmt = (v, d = 2) =>
  v == null || isNaN(v)
    ? "—"
    : v.toLocaleString("en-US", {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      });
const fmtUSD = (v) => (v == null || isNaN(v) ? "—" : "$" + fmt(v));
const fmtPct = (v) =>
  v == null || isNaN(v) ? "—" : (v >= 0 ? "+" : "") + fmt(v * 100) + "%";
const mono = { fontFamily: "'JetBrains Mono',monospace" };

// ── Derive market key (US/JPN/TW/KOR) from a Yahoo symbol suffix ──────────────
function marketFromYahoo(yahoo) {
  if (!yahoo) return "US";
  if (yahoo.endsWith(".KS") || yahoo.endsWith(".KQ")) return "KOR";
  if (yahoo.endsWith(".T")) return "JPN";
  if (yahoo.endsWith(".TW") || yahoo.endsWith(".TWO")) return "TW";
  return "US";
}

// ── 現金等價 (短債 / box-spread ETF，例如 BOXX) ───────────────────────────────
// metadata.json 標了 assetClass:"cash" 的部位是「停泊的現金」，不是股票曝險。
// 在這裡就把它從 PORTFOLIO 拆出來，後面所有股票統計 (市值、成本、群組配置、
// YTD、RS、均線訊號) 只吃 EQUITY，現金等價自己算成一塊獨立資產。
const isCashEquiv = (s) => !!s && s.assetClass === "cash";
const MARKETS = ["US", "JPN", "TW", "KOR"];
const EQUITY = {};
const CASH_EQUIV = [];
for (const m of MARKETS) {
  const list = PORTFOLIO[m] || [];
  EQUITY[m] = list.filter((s) => !isCashEquiv(s));
  for (const s of list) if (isCashEquiv(s)) CASH_EQUIV.push({ ...s, market: m });
}

