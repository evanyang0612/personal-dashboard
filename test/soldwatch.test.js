/*
  lib/soldwatch.js 的單元測試 — node --test test/*.test.js
  賣出的持股自動放進觀察名單：比對前後兩次 portfolio.json，消失的部位 = 賣出。
  最重要的防呆：券商 feed 整個沒抓到 (Schwab token 過期、玉山 IP 白名單) 不能當成全部賣光。
*/

const test = require("node:test");
const assert = require("node:assert");

const W = require("../lib/soldwatch");

const pos = (symbol, broker, extra = {}) => ({
  symbol, broker, name: symbol + " Inc", avg_cost_local: 100, currency: "USD", ...extra,
});
const feed = (positions, generated_at = "2026-11-05T08:00:00") => ({ generated_at, positions });

// ── snapshot ────────────────────────────────────────────────────────────────
test("snapshotFromFeed：依券商分組，記下名稱 / 均價 / 幣別 (賣掉之後 feed 裡就沒有了)", () => {
  const s = W.snapshotFromFeed(feed([pos("NVDA", "IB"), pos("2330.TW", "玉山證券", { avg_cost_local: 734, currency: "TWD" })]));
  assert.strictEqual(s.generatedAt, "2026-11-05T08:00:00");
  assert.deepStrictEqual(Object.keys(s.brokers).sort(), ["IB", "玉山證券"]);
  assert.deepStrictEqual(s.brokers["玉山證券"][0], { symbol: "2330.TW", name: "2330.TW Inc", avgCost: 734, currency: "TWD" });
});

// ── detectSold ──────────────────────────────────────────────────────────────
test("detectSold：前一次有、這一次沒有 → 賣出", () => {
  const prev = W.snapshotFromFeed(feed([pos("NVDA", "IB"), pos("AMD", "IB")]));
  const sold = W.detectSold(prev, feed([pos("NVDA", "IB")]));
  assert.deepStrictEqual(sold.map((s) => s.symbol), ["AMD"]);
});

test("detectSold：只賣一部分 (數量變少但還在) 不算賣出", () => {
  const prev = W.snapshotFromFeed(feed([pos("AMD", "IB", { qty: 100 })]));
  assert.deepStrictEqual(W.detectSold(prev, feed([pos("AMD", "IB", { qty: 50 })])), []);
});

test("detectSold：整個券商從 feed 消失 (token 過期 / IP 白名單) → 不當成賣光", () => {
  const prev = W.snapshotFromFeed(feed([pos("NVDA", "IB"), pos("ON", "Charles Schwab"), pos("VSH", "Charles Schwab")]));
  const sold = W.detectSold(prev, feed([pos("NVDA", "IB")]));
  assert.deepStrictEqual(sold, []);
});

test("detectSold：同一檔換券商 (A 賣掉、B 還有) 不算賣出", () => {
  const prev = W.snapshotFromFeed(feed([pos("AMD", "IB"), pos("NVDA", "IB")]));
  const sold = W.detectSold(prev, feed([pos("AMD", "Charles Schwab"), pos("NVDA", "IB")]));
  assert.deepStrictEqual(sold, []);
});

test("detectSold：沒有前一次快照 → 什麼都不算 (第一次啟動只建立基準)", () => {
  assert.deepStrictEqual(W.detectSold(null, feed([pos("NVDA", "IB")])), []);
});

// ── planWatchAdds ───────────────────────────────────────────────────────────
const META = {
  tickers: {
    AMD: { group: "CPU/GPU", trade: "swing" },
    "8002": { group: "Trading House", yahoo: "8002.T", name: "Marubeni" },
    BOXX: { assetClass: "cash" },
  },
};

test("planWatchAdds：賣出的股票帶原本的分組 / 長短線 / 賣出日期與原均價", () => {
  const prev = W.snapshotFromFeed(feed([pos("AMD", "IB", { avg_cost_local: 305.16 }), pos("NVDA", "IB")]));
  const { adds } = W.planWatchAdds(prev, feed([pos("NVDA", "IB")]), { meta: META, watchlist: [], date: "2026-11-05" });
  assert.deepStrictEqual(adds, [{
    yahoo: "AMD", name: "AMD Inc", group: "CPU/GPU", trade: "swing",
    notes: "2026-11-05 賣出 · 原均價 305.16 USD",
  }]);
});

test("planWatchAdds：沒標 trade 的 (長線) 進長線區；metadata 的 yahoo / name 優先", () => {
  const prev = W.snapshotFromFeed(feed([pos("8002.T", "IB", { avg_cost_local: 3229, currency: "JPY" }), pos("NVDA", "IB")]));
  const { adds } = W.planWatchAdds(prev, feed([pos("NVDA", "IB")]), { meta: META, watchlist: [], date: "2026-11-05" });
  assert.strictEqual(adds[0].trade, "long");
  assert.strictEqual(adds[0].yahoo, "8002.T");
  assert.strictEqual(adds[0].name, "Marubeni");
  assert.strictEqual(adds[0].group, "Trading House");
});

test("planWatchAdds：已經在觀察名單的不重複加；現金等價 (BOXX) 不加", () => {
  const prev = W.snapshotFromFeed(feed([pos("AMD", "IB"), pos("BOXX", "IB"), pos("NVDA", "IB")]));
  const { adds } = W.planWatchAdds(prev, feed([pos("NVDA", "IB")]), {
    meta: META, watchlist: [{ yahoo: "AMD" }], date: "2026-11-05",
  });
  assert.deepStrictEqual(adds, []);
});

test("planWatchAdds：回傳新快照，下次以它為基準", () => {
  const next = feed([pos("NVDA", "IB")], "2026-11-06T08:00:00");
  const { snapshot } = W.planWatchAdds(null, next, { meta: META, watchlist: [], date: "2026-11-06" });
  assert.strictEqual(snapshot.generatedAt, "2026-11-06T08:00:00");
  assert.deepStrictEqual(Object.keys(snapshot.brokers), ["IB"]);
});

test("planWatchAdds：券商 feed 消失時，新快照保留該券商的舊資料 — 恢復後才能正確比對", () => {
  const prev = W.snapshotFromFeed(feed([pos("NVDA", "IB"), pos("ON", "Charles Schwab")]));
  const outage = W.planWatchAdds(prev, feed([pos("NVDA", "IB")]), { meta: META, watchlist: [], date: "d" });
  assert.deepStrictEqual(outage.snapshot.brokers["Charles Schwab"].map((p) => p.symbol), ["ON"]);
  // Schwab 恢復、ON 已經賣掉 → 這時才算賣出
  const back = W.planWatchAdds(outage.snapshot, feed([pos("NVDA", "IB"), pos("CRWD", "Charles Schwab")]), {
    meta: META, watchlist: [], date: "d",
  });
  assert.deepStrictEqual(back.adds.map((a) => a.yahoo), ["ON"]);
});
