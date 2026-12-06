/*
  賣出自動進觀察名單 — 純函式 (不碰檔案)
  ======================================
  比對前後兩次 portfolio.json：前一次有、這一次整個不見的部位 = 賣出，
  帶著原本的分組、長短線、賣出日期與原均價放進觀察名單，方便之後找機會買回。

  防呆：券商 feed 整個沒抓到 (Schwab token 過期、玉山 IP 白名單) 時，那家券商在
  feed 裡會是 0 筆 — 不能當成全部賣光。所以只比對「兩次都有資料」的券商，
  沒資料的券商沿用舊快照，等它恢復再比。
*/

const { tradeOf } = require("./book");

const TICKER_SUFFIX = /\.(TWO|TW|KS|KQ|T)$/;
const tickerOf = (symbol) => symbol.replace(TICKER_SUFFIX, "");

function snapshotFromFeed(feed) {
  const brokers = {};
  for (const p of (feed && feed.positions) || []) {
    if (!p.symbol || !p.broker) continue;
    (brokers[p.broker] ||= []).push({
      symbol: p.symbol,
      name: p.name || p.symbol,
      avgCost: p.avg_cost_local ?? null,
      currency: p.currency || "",
    });
  }
  return { generatedAt: (feed && feed.generated_at) || null, brokers };
}

// 前一次快照 vs 這一次 feed → 賣出的部位 [{symbol, name, avgCost, currency, broker}]
function detectSold(prev, nextFeed) {
  if (!prev || !prev.brokers) return [];
  const next = snapshotFromFeed(nextFeed);
  const heldNow = new Set(Object.values(next.brokers).flat().map((p) => p.symbol));
  const sold = [];
  const seen = new Set();
  for (const [broker, list] of Object.entries(prev.brokers)) {
    if (!next.brokers[broker]) continue; // 這家券商這次沒資料 → 不判斷
    for (const p of list) {
      if (heldNow.has(p.symbol) || seen.has(p.symbol)) continue;
      seen.add(p.symbol);
      sold.push({ ...p, broker });
    }
  }
  return sold;
}

function fmtCost(n) {
  if (n == null || !Number.isFinite(n)) return null;
  return String(Math.round(n * 100) / 100);
}

// → { adds: addEntry 的參數陣列, snapshot: 下次比對用的新快照 }
function planWatchAdds(prev, nextFeed, { meta, watchlist, date }) {
  const tickers = (meta && meta.tickers) || {};
  const inList = new Set((watchlist || []).map((s) => s.yahoo));
  const adds = [];
  for (const p of detectSold(prev, nextFeed)) {
    const ticker = tickerOf(p.symbol);
    const m = tickers[ticker] || {};
    if (m.assetClass === "cash") continue; // 現金等價不是股票
    const yahoo = m.yahoo || p.symbol;
    if (inList.has(yahoo)) continue;
    inList.add(yahoo);
    const cost = fmtCost(p.avgCost);
    adds.push({
      yahoo,
      name: m.name || p.name,
      group: m.group || "",
      trade: tradeOf(meta, ticker),
      notes: `${date} 賣出` + (cost ? ` · 原均價 ${cost} ${p.currency}`.trimEnd() : ""),
    });
  }

  // 新快照：這次有資料的券商用新的，沒資料的沿用舊的 (恢復後才能正確比對)
  const snapshot = snapshotFromFeed(nextFeed);
  for (const [broker, list] of Object.entries((prev && prev.brokers) || {})) {
    if (!snapshot.brokers[broker]) snapshot.brokers[broker] = list;
  }
  return { adds, snapshot };
}

module.exports = { snapshotFromFeed, detectSold, planWatchAdds };
