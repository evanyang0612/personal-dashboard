/*
  lib/mail.js — 重要郵件通知 (分級、規則、整理時段、排版)
*/
const test = require("node:test");
const assert = require("node:assert");
const M = require("../lib/mail");

const mail = (o = {}) => ({
  id: "m1", thrid: "1849000000000000000", from: "Schwab API Support", fromAddr: "TraderAPI@Schwab.com",
  subject: "Re: Trader API account locked", date: Date.parse("2026-11-25T02:00:00Z"), replied: false, text: "...", ...o,
});
const cls = (o = {}) => ({ id: "m1", level: "yellow", summary: "Schwab 回覆", action: "", due: null, ...o });

test("level：回覆你寄出的信 (同一串有你寄的) 一律 🔴，就算模型說不重要", () => {
  assert.strictEqual(M.level(mail({ replied: true }), cls({ level: "gray" }), {}), "red");
});

test("level：寄件人規則 — important 升 🔴、mute 降 ⚪；可以寫整個網域 (@xxx)；大小寫不分", () => {
  const rules = { important: ["@isa.go.jp"], mute: ["traderapi@schwab.com", "@promo.example.com"] };
  assert.strictEqual(M.level(mail({ fromAddr: "info@ISA.go.jp" }), cls({ level: "gray" }), rules), "red");
  assert.strictEqual(M.level(mail(), cls({ level: "red" }), rules), "gray");
  assert.strictEqual(M.level(mail({ fromAddr: "a@promo.example.com" }), cls({ level: "yellow" }), rules), "gray");
  // 你自己回過的信，就算寄件人被靜音也要通知
  assert.strictEqual(M.level(mail({ replied: true }), cls({ level: "gray" }), rules), "red");
});

test("level：沒有規則就照模型；模型回奇怪的值當 🟡", () => {
  assert.strictEqual(M.level(mail(), cls({ level: "red" }), {}), "red");
  assert.strictEqual(M.level(mail(), cls({ level: "gray" }), {}), "gray");
  assert.strictEqual(M.level(mail(), cls({ level: "???" }), {}), "yellow");
  assert.strictEqual(M.level(mail(), null, {}), "yellow"); // 模型漏判 → 寧可多報
});

test("addRule：加進 important / mute，同一個寄件人只會在一邊", () => {
  let r = M.addRule({}, "mute", "News@Shop.com");
  assert.deepStrictEqual(r, { important: [], mute: ["news@shop.com"] });
  r = M.addRule(r, "important", "news@shop.com");
  assert.deepStrictEqual(r, { important: ["news@shop.com"], mute: [] });
  r = M.addRule(r, "important", "news@shop.com");
  assert.deepStrictEqual(r.important, ["news@shop.com"]);
});

test("digestSlot：08:00 / 18:00 過了而且上次整理在那之前 → 該整理；回傳那個時段", () => {
  const t = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime(); // 本機時區
  assert.strictEqual(M.digestSlot(t(25, 7, 30), t(25, 8, 10)), t(25, 8));
  assert.strictEqual(M.digestSlot(t(25, 8, 10), t(25, 9, 0)), null);
  assert.strictEqual(M.digestSlot(t(25, 8, 10), t(25, 18, 5)), t(25, 18));
  assert.strictEqual(M.digestSlot(t(24, 18, 5), t(25, 7, 0)), null);
  // Mac 睡了一整晚：醒來只補最近的一次，不會連推兩則
  assert.strictEqual(M.digestSlot(t(24, 7, 0), t(25, 8, 30)), t(25, 8));
  // 第一次跑 (沒有紀錄) 不補
  assert.strictEqual(M.digestSlot(null, t(25, 8, 30)), null);
});

test("gmailLink：thread id (十進位) → Gmail 網頁連結 (十六進位)", () => {
  assert.strictEqual(M.gmailLink("1849000000000000000"), "https://mail.google.com/mail/u/0/#all/19a8f7b41db28000");
});

test("alertText：🔴 通知 — 寄件人、主旨、摘要、要做什麼、期限、回覆標記，HTML 跳脫", () => {
  const it = { ...mail({ replied: true, subject: "Re: <API>" }), level: "red", summary: "帳號已解鎖", action: "重新登入開發者網站", due: "2026-12-01" };
  const txt = M.alertText(it);
  assert.match(txt, /🔴/);
  assert.match(txt, /Schwab API Support/);
  assert.match(txt, /Re: &lt;API&gt;/);
  assert.match(txt, /帳號已解鎖/);
  assert.match(txt, /👉 重新登入開發者網站/);
  assert.match(txt, /期限 12\/1/);
  assert.match(txt, /↩️ 你寄過信給對方/);
  assert.match(txt, /href="https:\/\/mail\.google\.com/);
});

test("digestText：🟡 整理 — 只列 🟡，依時間；沒有就回空字串", () => {
  const items = [
    { ...mail({ id: "a", subject: "包裹已出貨", date: 2 }), level: "yellow", summary: "Amazon 出貨" },
    { ...mail({ id: "b", subject: "促銷", date: 3 }), level: "gray", summary: "廣告" },
    { ...mail({ id: "c", subject: "對帳單", date: 1 }), level: "yellow", summary: "玉山 11 月對帳單" },
  ];
  const txt = M.digestText(items, "早上");
  assert.match(txt, /📧 郵件整理（早上，2 封）/);
  assert.ok(txt.indexOf("玉山") < txt.indexOf("Amazon"));
  assert.doesNotMatch(txt, /廣告/);
  assert.strictEqual(M.digestText([items[1]], "早上"), "");
});

test("userPrompt：每封信有編號、寄件人、主旨、內文 (截斷)；回覆標記告訴模型", () => {
  const p = M.userPrompt([mail({ text: "x".repeat(5000), replied: true })]);
  assert.match(p, /\[m1\]/);
  assert.match(p, /TraderAPI@Schwab.com/);
  assert.match(p, /你寄過信給對方/);
  assert.ok(p.length < 2500);
});

test("remember：已處理的 id 只留最近 3000 個；items 只留 14 天", () => {
  const now = Date.parse("2026-11-25T00:00:00Z");
  const st = { seen: Array.from({ length: 3000 }, (_, i) => `s${i}`), items: [{ id: "old", date: now - 15 * 86400000 }, { id: "new", date: now }] };
  const out = M.remember(st, ["x1", "x2"], [], now);
  assert.strictEqual(out.seen.length, 3000);
  assert.strictEqual(out.seen[2999], "x2");
  assert.deepStrictEqual(out.items.map((x) => x.id), ["new"]);
});

test("setHandled：標已處理 / 取消；只留還在 items 裡的 id", () => {
  let h = M.setHandled({}, "a", true, 100);
  h = M.setHandled(h, "b", true, 200);
  assert.deepStrictEqual(h, { a: 100, b: 200 });
  h = M.setHandled(h, "a", false, 300);
  assert.deepStrictEqual(h, { b: 200 });
  assert.deepStrictEqual(M.pruneHandled({ a: 1, b: 2, c: 3 }, [{ id: "b" }, { id: "c" }]), { b: 2, c: 3 });
});
