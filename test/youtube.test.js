/*
  lib/youtube.js — 解析 YouTube 搜尋頁 (面板音樂播放器找單曲，不用 API key)
*/
const test = require("node:test");
const assert = require("node:assert");
const Y = require("../lib/youtube");

const vr = (id, title, owner, len) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] },
  ownerText: { runs: [{ text: owner }] }, ...(len ? { lengthText: { simpleText: len } } : {}) } });
const page = (items) => `<html><script>var ytInitialData = ${JSON.stringify({ contents: { sectionListRenderer: { contents: [
  { itemSectionRenderer: { contents: items } }] } } })};</script></html>`;

test("parseSearch：抓 videoRenderer 的 id / 標題 / 頻道 / 長度；跳過直播 (沒有長度) 和重複", () => {
  const html = page([vr("EXaLvBGqQww", "張雨生 - 大海", "Timeless Music", "4:33"), { adSlotRenderer: {} },
    vr("live1", "直播", "X", null), vr("EXaLvBGqQww", "重複", "Y", "4:33"), vr("u1DCBy2ViW8", "大海 歌詞", "HXP", "4:39")]);
  assert.deepStrictEqual(Y.parseSearch(html), [
    { id: "EXaLvBGqQww", title: "張雨生 - 大海", channel: "Timeless Music", duration: "4:33" },
    { id: "u1DCBy2ViW8", title: "大海 歌詞", channel: "HXP", duration: "4:39" },
  ]);
});

test("parseSearch：格式變了 / 沒有資料 → 空陣列，不丟錯", () => {
  assert.deepStrictEqual(Y.parseSearch("<html>nothing</html>"), []);
  assert.deepStrictEqual(Y.parseSearch("<script>var ytInitialData = {broken;</script>"), []);
});

test("searchUrl：只搜影片", () => {
  assert.strictEqual(Y.searchUrl("張雨生 大海"),
    "https://www.youtube.com/results?search_query=%E5%BC%B5%E9%9B%A8%E7%94%9F%20%E5%A4%A7%E6%B5%B7&sp=EgIQAQ%253D%253D");
});

// ── 播放清單頁 (專輯曲目) ──
const lockup = (id, title, len, type = "LOCKUP_CONTENT_TYPE_VIDEO") => ({ lockupViewModel: { contentId: id, contentType: type,
  metadata: { lockupMetadataViewModel: { title: { content: title } } },
  contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: len } }] } }] } } } });
const pvr = (id, title, len) => ({ playlistVideoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len } } });

test("parsePlaylist：新版 lockupViewModel 和舊版 playlistVideoRenderer 都讀；照順序、不重複、跳過非影片", () => {
  const html = page([lockup("oEj25I81cBQ", "我期待", "3:38"), lockup("PLxx", "別的清單", "", "LOCKUP_CONTENT_TYPE_PLAYLIST"),
    pvr("55EmrOCXiNQ", "我是多麼想", "5:50"), lockup("oEj25I81cBQ", "重複", "3:38"), lockup("RRHAHETroEw", "動物的悲歌", "1:05:04")]);
  assert.deepStrictEqual(Y.parsePlaylist(html), [
    { id: "oEj25I81cBQ", title: "我期待", duration: "3:38" },
    { id: "55EmrOCXiNQ", title: "我是多麼想", duration: "5:50" },
    { id: "RRHAHETroEw", title: "動物的悲歌", duration: "1:05:04" },
  ]);
  assert.deepStrictEqual(Y.parsePlaylist("nope"), []);
});
