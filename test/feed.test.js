/*
  lib/feed.js — portfolio.json 的券商狀態
  以前只看「feed 裡有沒有這家的持股」判斷要不要用 portfolio.js 的舊資料：
  券商抓取失敗或全部賣光時，舊持股就會冒出來。現在 feed 多了 brokers 欄位。
*/
const test = require("node:test");
const assert = require("node:assert");
const F = require("../lib/feed");

const MAP = { "Interactive Brokers": "IB", "Charles Schwab": "Schwab", "玉山證券": "E.SUN" };

test("coveredBrokers：brokers 欄位 + 有持股 + 有現金的券商都算 (短名稱)，含 0 持股的 ok 券商", () => {
  const feed = {
    brokers: { "玉山證券": { status: "ok", last_ok: "t" } },
    positions: [{ broker: "Interactive Brokers" }],
    cash: { "Charles Schwab": { USD: 1 } },
  };
  assert.deepStrictEqual(F.coveredBrokers(feed, MAP).sort(), ["E.SUN", "IB", "Schwab"]);
});

test("coveredBrokers：舊格式 feed (沒有 brokers 欄位) 仍可用", () => {
  assert.deepStrictEqual(F.coveredBrokers({ positions: [{ broker: "Charles Schwab" }] }, MAP), ["Schwab"]);
  assert.deepStrictEqual(F.coveredBrokers({}, MAP), []);
});

test("brokerAlerts：只列出不是 ok 的券商，給 dashboard 顯示警告", () => {
  const feed = { brokers: {
    "Interactive Brokers": { status: "ok", last_ok: "a" },
    "Charles Schwab": { status: "stale", last_ok: "2026-11-19T09:00:00", error: "token expired" },
    "玉山證券": { status: "missing", last_ok: null, error: "login failed" },
  } };
  assert.deepStrictEqual(F.brokerAlerts(feed, MAP), [
    { broker: "Schwab", status: "stale", lastOk: "2026-11-19T09:00:00", error: "token expired", reason: "auth" },
    { broker: "E.SUN", status: "missing", lastOk: null, error: "login failed", reason: "other" },
  ]);
  assert.deepStrictEqual(F.brokerAlerts({}, MAP), []);
});

test("failReason：維護中 / 授權問題 / 其他 — 不再一律說成授權過期", () => {
  assert.strictEqual(F.failReason("AGA0000: 系統維護暫停登入。系統於 08:00 ~ 13:00 進行維護作業"), "maintenance");
  assert.strictEqual(F.failReason("HTTP 503: scheduled maintenance"), "maintenance");
  assert.strictEqual(F.failReason("refresh token expired"), "auth");
  assert.strictEqual(F.failReason("HTTP 401: Unauthorized"), "auth");
  assert.strictEqual(F.failReason("invalid_grant"), "auth");
  assert.strictEqual(F.failReason("HTTP 500: Internal error"), "other");
  assert.strictEqual(F.failReason(null), "other");
});
