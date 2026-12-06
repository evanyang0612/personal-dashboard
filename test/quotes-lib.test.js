/*
  lib/quotes.js — 自己加的名言 (data/quotes.json)：新增、刪除
*/
const test = require("node:test");
const assert = require("node:assert");
const Q = require("../lib/quotes");

const NOW = 1764200000000;
let n = 0;
const newId = () => `q${++n}`;

test("add：有中文的存 zh、全英文的存 en；出處可空；內容去頭尾空白；空的擋下", () => {
  let st = Q.add({}, { text: "  道可道，非常道。 ", by: "老子" }, { now: NOW, newId });
  st = Q.add(st, { text: "Stay hungry, stay foolish.", by: "" }, { now: NOW, newId });
  assert.deepStrictEqual(st.items[0], { id: "q1", zh: "道可道，非常道。", by: "老子", createdAt: NOW });
  assert.deepStrictEqual(st.items[1], { id: "q2", en: "Stay hungry, stay foolish.", by: "", createdAt: NOW });
  assert.throws(() => Q.add(st, { text: "   ", by: "x" }, { now: NOW, newId }), /內容/);
});

test("add：太長的截斷 (內容 500、出處 100)", () => {
  const st = Q.add({}, { text: "a".repeat(600), by: "b".repeat(200) }, { now: NOW, newId });
  assert.strictEqual(st.items[0].en.length, 500);
  assert.strictEqual(st.items[0].by.length, 100);
});

test("remove：刪掉指定的；找不到的擋下", () => {
  let st = Q.add({}, { text: "A", by: "" }, { now: NOW, newId });
  const id = st.items[0].id;
  st = Q.remove(st, id);
  assert.deepStrictEqual(st.items, []);
  assert.throws(() => Q.remove(st, id), /找不到/);
});

test("hide：內建的名言用原文當 key 藏起來；重複藏不會重複；空 key 擋下；restoreAll 全部復原", () => {
  let st = Q.add({}, { text: "A", by: "" }, { now: NOW, newId });
  st = Q.hide(st, "上善若水。水善利萬物而不爭。");
  st = Q.hide(st, "上善若水。水善利萬物而不爭。");
  assert.deepStrictEqual(Q.hidden(st), ["上善若水。水善利萬物而不爭。"]);
  assert.strictEqual(st.items.length, 1);
  assert.throws(() => Q.hide(st, "  "), /哪一句/);
  st = Q.restoreAll(st);
  assert.deepStrictEqual(Q.hidden(st), []);
  assert.strictEqual(st.items.length, 1);
});
