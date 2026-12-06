/*
  lib/watchlist.js 的單元測試 — node --test test/*.test.js
  觀察名單：前端新增/刪除 (清單操作 + 代號解析) 與「進場判斷」。
*/

const test = require("node:test");
const assert = require("node:assert");

const {
  candidateSymbols, tickerFromYahoo, addEntry, removeEntry, updateEntry, entryVerdict,
} = require("../lib/watchlist");

// ── 代號解析 ────────────────────────────────────────────────────────────────
test("candidateSymbols：依市場補 Yahoo 後綴，台股/韓股兩個交易所都試", () => {
  assert.deepStrictEqual(candidateSymbols("aapl", "US"), ["AAPL"]);
  assert.deepStrictEqual(candidateSymbols(" 2330 ", "TW"), ["2330.TW", "2330.TWO"]);
  assert.deepStrictEqual(candidateSymbols("6857", "JPN"), ["6857.T"]);
  assert.deepStrictEqual(candidateSymbols("005930", "KOR"), ["005930.KS", "005930.KQ"]);
});

test("candidateSymbols：已帶後綴就照用，不再亂補", () => {
  assert.deepStrictEqual(candidateSymbols("6488.two", "TW"), ["6488.TWO"]);
  assert.deepStrictEqual(candidateSymbols("BRK-B", "US"), ["BRK-B"]);
});

test("candidateSymbols：空字串或怪字元直接拒絕 (會被拼進 Yahoo URL)", () => {
  assert.throws(() => candidateSymbols("", "US"), /代號/);
  assert.throws(() => candidateSymbols("AA PL", "US"), /代號/);
  assert.throws(() => candidateSymbols("A/../B", "US"), /代號/);
  assert.throws(() => candidateSymbols("AAPL", "MARS"), /市場/);
});

test("tickerFromYahoo：去掉市場後綴", () => {
  assert.strictEqual(tickerFromYahoo("2330.TW"), "2330");
  assert.strictEqual(tickerFromYahoo("6488.TWO"), "6488");
  assert.strictEqual(tickerFromYahoo("285A.T"), "285A");
  assert.strictEqual(tickerFromYahoo("005930.KQ"), "005930");
  assert.strictEqual(tickerFromYahoo("BRK-B"), "BRK-B");
});

// ── 清單操作 ────────────────────────────────────────────────────────────────
const LIST = [{ ticker: "AAPL", yahoo: "AAPL", name: "Apple", group: "Big Tech", notes: "" }];

test("addEntry：新增到最後，ticker 由 yahoo 推出，不改到原陣列", () => {
  const out = addEntry(LIST, { yahoo: "2330.TW", name: "TSMC", group: "Foundry" });
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[1], { ticker: "2330", yahoo: "2330.TW", name: "TSMC", group: "Foundry", notes: "", trade: "swing" });
  assert.strictEqual(LIST.length, 1);
});

test("addEntry：同一個 yahoo 代號不能加兩次", () => {
  assert.throws(() => addEntry(LIST, { yahoo: "AAPL", name: "Apple" }), /已在觀察名單/);
});

test("removeEntry：照 yahoo 代號刪；不存在就報錯", () => {
  assert.deepStrictEqual(removeEntry(LIST, "AAPL"), []);
  assert.throws(() => removeEntry(LIST, "MSFT"), /不在觀察名單/);
});

test("updateEntry：只改 group / notes，其他欄位傳了也不理", () => {
  const out = updateEntry(LIST, "AAPL", { notes: "  等回踩 ", group: "Consumer", yahoo: "HACK", name: "x" });
  assert.deepStrictEqual(out[0], { ticker: "AAPL", yahoo: "AAPL", name: "Apple", group: "Consumer", notes: "等回踩" });
});

// ── 進場判斷 ────────────────────────────────────────────────────────────────
// 預設：Stage 2、上升結構、貼著 MA20、無訊號
function ctx(over = {}) {
  return {
    price: 100, ma20: 98,
    weinstein: { stage: 2, drawdown: 0.05 },
    structure: { state: "up", breakStatus: null, lastSwingLow: 92, lastSwingHigh: 110 },
    swingSignals: [],
    ...over,
  };
}

test("Stage 4 → 別碰，即使有買訊也一樣 (週線否決)", () => {
  const v = entryVerdict(ctx({ weinstein: { stage: 4 }, swingSignals: [{ key: "BUY_SHAKEOUT", side: "buy", label: "洗盤結束" }] }));
  assert.strictEqual(v.key, "AVOID");
});

test("HL 跌破確認 → 別碰", () => {
  assert.strictEqual(entryVerdict(ctx({ structure: { state: "up", breakStatus: "confirmed", lastSwingLow: 92 } })).key, "AVOID");
});

test("有買訊 → 可進場，理由帶訊號名稱", () => {
  const v = entryVerdict(ctx({ swingSignals: [{ key: "BUY_PULLBACK", side: "buy", label: "回踩進場" }] }));
  assert.strictEqual(v.key, "BUY");
  assert.match(v.reason, /回踩進場/);
});

test("Stage 2 但離 MA20 太遠 → 等回踩，不追高", () => {
  assert.strictEqual(entryVerdict(ctx({ price: 112, ma20: 100 })).key, "WAIT");
});

test("Stage 2、位置合理、沒訊號 → 趨勢中", () => {
  assert.strictEqual(entryVerdict(ctx()).key, "TREND");
});

test("Stage 1 / 3 → 觀察", () => {
  assert.strictEqual(entryVerdict(ctx({ weinstein: { stage: 1 } })).key, "WATCH");
  assert.strictEqual(entryVerdict(ctx({ weinstein: { stage: 3 } })).key, "WATCH");
});

test("停損參考 = 最近波段低點，風險 % = 離現價多遠；壓力 = 最近波段高點", () => {
  const v = entryVerdict(ctx());
  assert.strictEqual(v.stop, 92);
  assert.ok(Math.abs(v.riskPct - 0.08) < 1e-9);
  assert.strictEqual(v.target, 110);
  assert.ok(Math.abs(v.upsidePct - 0.10) < 1e-9);
});

test("波段低點在現價之上 (已跌破) → 沒有可用停損，不給負的風險", () => {
  const v = entryVerdict(ctx({ price: 90 }));
  assert.strictEqual(v.stop, null);
  assert.strictEqual(v.riskPct, null);
});

test("資料不足 (沒週線也沒結構) → 不給判斷", () => {
  assert.strictEqual(entryVerdict({ price: 100, ma20: 100, swingSignals: [] }), null);
});

test("HL 跌破待確認 (warning) → 觀察，不能說趨勢中", () => {
  const v = entryVerdict(ctx({ price: 90, structure: { state: "up", breakStatus: "warning", lastSwingLow: 92, lastSwingHigh: 110 } }));
  assert.strictEqual(v.key, "WATCH");
  assert.match(v.reason, /待確認/);
});

// ── 長線 / 短線 (左側 / 右側) ────────────────────────────────────────────────
test("addEntry 帶 trade；沒給就是 swing (右側)，亂給的值拒絕", () => {
  assert.strictEqual(addEntry([], { yahoo: "LLY", name: "Lilly", trade: "long" })[0].trade, "long");
  assert.strictEqual(addEntry([], { yahoo: "LLY", name: "Lilly" })[0].trade, "swing");
  assert.throws(() => addEntry([], { yahoo: "LLY", name: "Lilly", trade: "short" }), /trade/);
});

test("updateEntry 可以切換 trade，亂給的值拒絕", () => {
  assert.strictEqual(updateEntry(LIST, "AAPL", { trade: "long" })[0].trade, "long");
  assert.throws(() => updateEntry(LIST, "AAPL", { trade: "x" }), /trade/);
});

const { leftVerdict } = require("../lib/watchlist");
// 預設：Stage 2、站在 30 週線上方 2%、距高點 10%、復甦普通
function lctx(w = {}, over = {}) {
  return {
    price: 102,
    weinstein: {
      stage: 2, ma30w: 100, dev: 0.02, drawdown: 0.10,
      platform: null, recovery: { score: 40, stoppedFalling: true },
      ...w,
    },
    bollinger: { percentB: 0.5 },
    ...over,
  };
}

test("左側：Stage 4 還在創新低 → 別接刀", () => {
  const v = leftVerdict(lctx({ stage: 4, dev: -0.2, recovery: { score: 0, stoppedFalling: false } }));
  assert.strictEqual(v.key, "AVOID");
  assert.match(v.label, /接刀/);
});

test("左側：Stage 2 回到 30 週線附近 → 分批承接", () => {
  const v = leftVerdict(lctx());
  assert.strictEqual(v.key, "BUY");
  assert.match(v.reason, /30 週線/);
});

test("左側：Stage 2 但離 30 週線很遠 → 等拉回 (長線不追)", () => {
  assert.strictEqual(leftVerdict(lctx({ dev: 0.25 })).key, "WAIT");
});

test("左側：跌深 + 止跌 + 底部成形 (復甦分數夠) → 分批承接", () => {
  const v = leftVerdict(lctx({ stage: 1, dev: -0.02, drawdown: 0.35, recovery: { score: 60, stoppedFalling: true } }));
  assert.strictEqual(v.key, "BUY");
  assert.match(v.reason, /復甦 60/);
});

test("左側：止跌但底部還沒成形 → 觀察", () => {
  assert.strictEqual(leftVerdict(lctx({ stage: 4, dev: -0.1, drawdown: 0.4, recovery: { score: 20, stoppedFalling: true } })).key, "WATCH");
});

test("左側：Stage 3 築頂 → 觀察，不在高檔承接", () => {
  assert.strictEqual(leftVerdict(lctx({ stage: 3, dev: -0.01 })).key, "WATCH");
});

test("左側：日線超賣 + 長期趨勢沒壞 (Stage 2) → 分批承接", () => {
  assert.strictEqual(leftVerdict(lctx({ dev: 0.10 }, { bollinger: { percentB: -0.05 } })).key, "BUY");
});

test("左側：防守 = 平台下緣，空間 = 回到 52 週高點", () => {
  const v = leftVerdict(lctx({ platform: { low: 90, high: 110, active: true } }));
  assert.strictEqual(v.stop, 90);
  assert.ok(Math.abs(v.riskPct - 12 / 102) < 1e-9);
  // drawdown 10% → 前高 = 102/0.9 = 113.33，空間 = 1/0.9 − 1
  assert.ok(Math.abs(v.upsidePct - (1 / 0.9 - 1)) < 1e-9);
});

test("左側：沒有週線資料 → 不給判斷", () => {
  assert.strictEqual(leftVerdict({ price: 100, weinstein: null }), null);
});
