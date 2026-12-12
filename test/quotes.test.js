/*
  public/quotes.js — 名言佳句：資料格式、每天一句
*/
const test = require("node:test");
const assert = require("node:assert");
const { QUOTES, quoteOfDay } = require("../public/quotes.js");

test("每句都有英文和兩種語言的出處；英文欄位不能有中文；中文原文 (有的話) 要有中文", () => {
  const cjk = /[一-鿿]/;
  for (const q of QUOTES) {
    assert.ok(q.en && q.by && q.byEn, JSON.stringify(q));
    assert.ok(!cjk.test(q.en) && !cjk.test(q.byEn), `英文有中文：${q.en}`);
    if (q.zh) assert.ok(cjk.test(q.zh), q.zh);
  }
  assert.ok(QUOTES.some((q) => q.en === "What the wise man does in the beginning, the fool does in the end."));
});

test("英文原文的要有中文翻譯；古文都有白話翻譯 (plain)，白話的不用", () => {
  const cjk = /[\u4e00-\u9fff]/;
  for (const q of QUOTES) {
    assert.ok(q.zh, `沒有中文：${q.en}`);
    if (q.orig === "en") assert.ok(!q.plain, `白話的不用翻譯：${q.en}`);
    else assert.ok(q.plain && cjk.test(q.plain), `沒有白話翻譯：${q.zh}`);
  }
  const w = QUOTES.find((q) => q.en.startsWith("What the wise man"));
  assert.strictEqual(w.orig, "en");
});

test("quoteOfDay：同一天固定、隔天換下一句、跨月跨年連續、在範圍內", () => {
  const list = ["a", "b", "c"];
  assert.strictEqual(quoteOfDay("2026-11-27", list), quoteOfDay("2026-11-27", list));
  assert.strictEqual(quoteOfDay("2026-11-28", list), (quoteOfDay("2026-11-27", list) + 1) % 3);
  assert.strictEqual(quoteOfDay("2027-01-01", list), (quoteOfDay("2026-12-31", list) + 1) % 3);
  const i = quoteOfDay("2026-11-27");
  assert.ok(i >= 0 && i < QUOTES.length);
});

test("卡內基：至少 8 句、出處都以「卡內基」開頭 (名言頁靠這個分類)、都是英文原文", () => {
  const c = QUOTES.filter((q) => q.by.startsWith("卡內基"));
  assert.ok(c.length >= 8, `只有 ${c.length} 句`);
  for (const q of c) {
    assert.strictEqual(q.orig, "en", q.en);
    assert.ok(q.byEn.startsWith("Dale Carnegie"), q.byEn);
  }
});
