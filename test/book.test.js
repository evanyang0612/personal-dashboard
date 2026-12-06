/*
  lib/book.js 的單元測試 — node --test test/
  長線 / 短線分帳：每檔持股屬於哪一本帳，server 的 PORTFOLIO 與停損判定共用這一份。
*/

const test = require("node:test");
const assert = require("node:assert");

const { tradeOf } = require("../lib/book");

test("ticker 標了 trade:swing → 短線", () => {
  const meta = { tickers: { VSH: { trade: "swing" } } };
  assert.strictEqual(tradeOf(meta, "VSH"), "swing");
});

test("ticker 沒標 trade → 用 defaults.trade", () => {
  const meta = { defaults: { trade: "swing" }, tickers: { NVDA: {} } };
  assert.strictEqual(tradeOf(meta, "NVDA"), "swing");
});

test("metadata 完全沒有 trade 資訊 → 長線 (預設不喊停損)", () => {
  assert.strictEqual(tradeOf({}, "NVDA"), "long");
  assert.strictEqual(tradeOf(undefined, "NVDA"), "long");
});

test("不認得的 trade 值一律當長線，不讓打錯字的部位跑進短線帳", () => {
  const meta = { tickers: { X: { trade: "Swing " } } };
  assert.strictEqual(tradeOf(meta, "X"), "long");
});

// ── setTrade：面板上切換長短線 → 改寫 metadata ──────────────────────────────
const { setTrade, isLocalWriter } = require("../lib/book");

test("setTrade 設成 swing：只動 trade，其他欄位與其他 ticker 不變", () => {
  const meta = { defaults: { trade: "long" }, tickers: { AMD: { group: "GPU", posType: "Core" }, MU: { group: "Memory" } } };
  const out = setTrade(meta, "AMD", "swing");
  assert.deepStrictEqual(out.tickers.AMD, { group: "GPU", posType: "Core", trade: "swing" });
  assert.deepStrictEqual(out.tickers.MU, { group: "Memory" });
  assert.strictEqual(meta.tickers.AMD.trade, undefined, "不可改到傳進來的物件");
});

test("setTrade 設回 long：直接拿掉 trade 欄位 (沒標 = 長線)，不留冗餘", () => {
  const meta = { tickers: { VSH: { group: "Passive", trade: "swing" } } };
  assert.deepStrictEqual(setTrade(meta, "VSH", "long").tickers.VSH, { group: "Passive" });
});

test("setTrade：metadata 裡還沒分類的 ticker 不收 — 先分類 (group/posType) 再切", () => {
  assert.throws(() => setTrade({ tickers: {} }, "NEWCO", "swing"), /未分類/);
});

test("setTrade：不認得的 trade 值直接拒絕，不寫檔", () => {
  assert.throws(() => setTrade({ tickers: { AMD: {} } }, "AMD", "short"), /trade/);
});

test("isLocalWriter：本機 + 同源 (或無 Origin，如 curl) 才可寫", () => {
  const ok = (remote, origin) => isLocalWriter({ remoteAddress: remote, origin, port: 3456 });
  assert.strictEqual(ok("127.0.0.1", "http://localhost:3456"), true);
  assert.strictEqual(ok("::1", "http://127.0.0.1:3456"), true);
  assert.strictEqual(ok("::ffff:127.0.0.1", undefined), true);
  assert.strictEqual(ok("192.168.1.20", "http://localhost:3456"), false, "區網來的擋掉");
  assert.strictEqual(ok("127.0.0.1", "https://evil.example"), false, "別的網站跨站打本機擋掉");
  assert.strictEqual(ok("127.0.0.1", "http://localhost:9999"), false);
});

test("setTrade：defaults 若是 swing，設回 long 要明寫，不能靠拿掉欄位", () => {
  const meta = { defaults: { trade: "swing" }, tickers: { AMD: { trade: "swing" } } };
  const out = setTrade(meta, "AMD", "long");
  assert.strictEqual(tradeOf(out, "AMD"), "long");
});
