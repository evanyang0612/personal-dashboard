/*
  lib/residency.js — 🇯🇵 永住申請檢查表的狀態 (data/residency.json)：申請類別、每份文件的打勾/取得日/備註
  public/residency.js — 文件清單 (依類別換年數、高度人材才有的項目)、3 個月期限
*/
const test = require("node:test");
const assert = require("node:assert");
const R = require("../lib/residency");
const { DOCS, TRACKS, docsFor, docName, isStale } = require("../public/residency.js");

test("setTrack：只接受定義過的類別", () => {
  assert.strictEqual(R.setTrack({}, "hsp80").track, "hsp80");
  assert.throws(() => R.setTrack({}, "xyz"), /類別/);
});

test("update：打勾、取得日、備註分開改，不會互相蓋掉；未知文件擋下", () => {
  let st = R.update({}, { id: "juminhyo", done: true }, DOCS);
  st = R.update(st, { id: "juminhyo", date: "2026-11-20" }, DOCS);
  st = R.update(st, { id: "juminhyo", note: "  鏡支所  " }, DOCS);
  assert.deepStrictEqual(st.items.juminhyo, { done: true, date: "2026-11-20", note: "鏡支所" });
  st = R.update(st, { id: "juminhyo", date: "" }, DOCS);
  assert.strictEqual(st.items.juminhyo.date, "");
  assert.throws(() => R.update(st, { id: "nope", done: true }, DOCS), /找不到/);
  assert.throws(() => R.update(st, { id: "juminhyo", date: "11/20" }, DOCS), /日期/);
});

test("docsFor：一般類別沒有積分表；高度人材有；年數跟著類別換", () => {
  const ids = (t) => docsFor(t).map((d) => d.id);
  assert.ok(!ids("std").includes("points_now"));
  assert.ok(ids("hsp70").includes("points_now") && ids("hsp80").includes("points_past"));
  const kazei = DOCS.find((d) => d.id === "kazei");
  assert.match(docName(kazei, "std"), /5年/);
  assert.match(docName(kazei, "hsp70"), /3年/);
  assert.match(docName(kazei, "hsp80"), /1年/);
  assert.ok(TRACKS.std && TRACKS.hsp70 && TRACKS.hsp80);
  assert.strictEqual(new Set(DOCS.map((d) => d.id)).size, DOCS.length, "id 不能重複");
});

test("配偶者類別：住民稅 3 年、年金 2 年；要戶籍謄本，沒有理由書和積分表", () => {
  const ids = docsFor("spouse").map((d) => d.id);
  assert.ok(ids.includes("koseki") && ids.includes("hosho"));
  assert.ok(!ids.includes("reason") && !ids.includes("points_now"));
  assert.ok(!docsFor("std").map((d) => d.id).includes("koseki"));
  assert.ok(ids.includes("shitsumonsho") && ids.includes("spouseKokuzei"));
  assert.ok(!docsFor("std").map((d) => d.id).includes("shitsumonsho"));
  assert.match(docName(DOCS.find((d) => d.id === "kazei"), "spouse"), /3年/);
  assert.match(docName(DOCS.find((d) => d.id === "nenkin"), "spouse"), /2年/);
});

test("isStale：要 3 個月內發行的文件，取得日超過 3 個月就算過期", () => {
  const fresh = DOCS.find((d) => d.id === "juminhyo");
  assert.ok(fresh.fresh);
  assert.strictEqual(isStale(fresh, "2026-08-27", "2026-11-28"), true);
  assert.strictEqual(isStale(fresh, "2026-08-28", "2026-11-28"), false);
  assert.strictEqual(isStale(fresh, "", "2026-11-28"), false);
  const passport = DOCS.find((d) => d.id === "passport");
  assert.strictEqual(isStale(passport, "2020-01-01", "2026-11-28"), false);
});
