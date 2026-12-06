/*
  portfolio.json (stock-portfolio/main.py 產生) 的券商狀態 — 純函式
  feed.brokers = { 券商全名: { status: "ok" | "stale" | "missing", last_ok, error? } }
    ok      這次抓成功 (就算 0 持股)
    stale   這次失敗，持股與現金沿用 last_ok 那次
    missing 這次失敗，也沒有上一次的資料
*/

const short = (map, name) => map[name] || name;

// 哪些券商由 feed 負責 → 這些券商不再使用 portfolio.js 的 fallback
function coveredBrokers(feed, map) {
  const set = new Set();
  for (const name of Object.keys(feed?.brokers || {})) set.add(short(map, name));
  for (const p of feed?.positions || []) if (p.broker) set.add(short(map, p.broker));
  for (const name of Object.keys(feed?.cash || {})) set.add(short(map, name));
  return [...set];
}

function brokerAlerts(feed, map) {
  return Object.entries(feed?.brokers || {})
    .filter(([, b]) => b && b.status !== "ok")
    .map(([name, b]) => ({ broker: short(map, name), status: b.status, lastOk: b.last_ok ?? null, error: b.error ?? null }));
}

module.exports = { coveredBrokers, brokerAlerts };
