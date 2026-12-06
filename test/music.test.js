/*
  lib/music.js — 我的最愛歌單 (面板 🎵 播放器)
*/
const test = require("node:test");
const assert = require("node:assert");
const Mu = require("../lib/music");

const v = (id, title = id) => ({ id, title, channel: "c", duration: "4:00" });

test("apply add：加到最後；同一首不重複；欄位只留需要的", () => {
  let f = Mu.apply([], { action: "add", video: { ...v("a"), junk: 1 } });
  f = Mu.apply(f, { action: "add", video: v("b") });
  f = Mu.apply(f, { action: "add", video: v("a", "又一次") });
  assert.deepStrictEqual(f, [v("a"), v("b")]);
});

test("apply remove / move (上移、下移，到頭就不動)", () => {
  let f = [v("a"), v("b"), v("c")];
  f = Mu.apply(f, { action: "move", id: "c", dir: -1 });
  assert.deepStrictEqual(f.map((x) => x.id), ["a", "c", "b"]);
  f = Mu.apply(f, { action: "move", id: "a", dir: -1 });
  assert.deepStrictEqual(f.map((x) => x.id), ["a", "c", "b"]);
  f = Mu.apply(f, { action: "remove", id: "c" });
  assert.deepStrictEqual(f.map((x) => x.id), ["a", "b"]);
});

test("apply：不合法的 → 丟錯", () => {
  assert.throws(() => Mu.apply([], { action: "add", video: { id: "bad id!" } }), /影片/);
  assert.throws(() => Mu.apply([], { action: "nope" }), /action/);
  assert.throws(() => Mu.apply(Array.from({ length: 500 }, (_, i) => v("x" + i)), { action: "add", video: v("new") }), /500/);
});

test("pickBest：挑官方 / 原唱的版本 (滾石、Tom Chang 官方頻道優先)，避開翻唱和現場", () => {
  const items = [
    { id: "cover1", title: "大海 翻唱", channel: "某人", duration: "4:30" },
    { id: "live1", title: "張雨生 大海 LIVE", channel: "X", duration: "4:10" },
    { id: "off1", title: "張雨生 Tom Chang - 大海 (official MV)", channel: "Timeless Music", duration: "4:33" },
    { id: "rock1", title: "張雨生【大海】", channel: "滾石唱片 ROCK RECORDS", duration: "4:35" },
  ];
  assert.strictEqual(Mu.pickBest(items).id, "rock1");
  assert.strictEqual(Mu.pickBest(items.slice(0, 3)).id, "off1");
  assert.strictEqual(Mu.pickBest([]), null);
});

// ── 💿 專輯 ──
const tr = (id) => ({ id, title: "歌" + id, duration: "4:00" });
test("applyAlbum add：存名稱 / 年份 / 曲目；同名覆蓋 (重新抓曲目)；沒有曲目擋下", () => {
  let a = Mu.applyAlbum([], { action: "addAlbum", name: "口是心非", year: 1997, tracks: [tr("a1"), tr("a2")] });
  assert.deepStrictEqual(a, [{ name: "口是心非", year: 1997, tracks: [tr("a1"), tr("a2")] }]);
  a = Mu.applyAlbum(a, { action: "addAlbum", name: "口是心非", year: 1997, tracks: [tr("b1")] });
  assert.strictEqual(a.length, 1);
  assert.deepStrictEqual(a[0].tracks, [tr("b1")]);
  assert.throws(() => Mu.applyAlbum(a, { action: "addAlbum", name: "空的", tracks: [] }), /曲目/);
});

test("applyAlbum remove / move", () => {
  let a = [{ name: "A", tracks: [tr("1")] }, { name: "B", tracks: [tr("2")] }];
  a = Mu.applyAlbum(a, { action: "moveAlbum", name: "B", dir: -1 });
  assert.deepStrictEqual(a.map((x) => x.name), ["B", "A"]);
  a = Mu.applyAlbum(a, { action: "removeAlbum", name: "B" });
  assert.deepStrictEqual(a.map((x) => x.name), ["A"]);
});

test("cleanTrackTitle：拿掉歌手名、官方 / 動態歌詞等字樣，只留歌名", () => {
  assert.strictEqual(Mu.cleanTrackTitle("張雨生 Tom Chang -《我是多麼想》Official Lyric Video"), "我是多麼想");
  assert.strictEqual(Mu.cleanTrackTitle("張雨生〈費盡心思〉動態歌詞影片"), "費盡心思");
  assert.strictEqual(Mu.cleanTrackTitle("張雨生 Tom Chang -   我期待 (official 官方完整版MV)"), "我期待");
  assert.strictEqual(Mu.cleanTrackTitle("The Indian"), "The Indian");
});
