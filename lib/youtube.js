/*
  YouTube 搜尋 (面板 🎵 播放器找單曲) — 純函式
  ============================================
  不用 API key：server 抓 YouTube 搜尋頁，從頁面裡的 ytInitialData 取出影片。
  YouTube 改版可能讓格式變掉 → 解析失敗就回空陣列 (播放清單照樣能用)。
*/

const searchUrl = (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`; // 只要影片

function parseSearch(html, limit = 20) {
  let data;
  try {
    const m = String(html).match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!m) return [];
    data = JSON.parse(m[1]);
  } catch {
    return [];
  }
  const out = [];
  const seen = new Set();
  const walk = (o) => {
    if (out.length >= limit || !o || typeof o !== "object") return;
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    const v = o.videoRenderer;
    if (v && v.videoId && v.lengthText && !seen.has(v.videoId)) { // 沒有長度 = 直播 / 首播，不收
      seen.add(v.videoId);
      out.push({
        id: v.videoId,
        title: (v.title?.runs || []).map((r) => r.text).join("") || v.title?.simpleText || "",
        channel: (v.ownerText?.runs || []).map((r) => r.text).join(""),
        duration: v.lengthText.simpleText || "",
      });
    }
    for (const k of Object.keys(o)) walk(o[k]);
  };
  walk(data);
  return out;
}

// 播放清單頁 (專輯曲目)：新版是 lockupViewModel (contentType VIDEO)，舊版是 playlistVideoRenderer
const playlistUrl = (id) => `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`;
function parsePlaylist(html, limit = 100) {
  let data;
  try {
    const m = String(html).match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!m) return [];
    data = JSON.parse(m[1]);
  } catch {
    return [];
  }
  const out = [];
  const seen = new Set();
  const add = (id, title, duration) => {
    if (!id || seen.has(id) || out.length >= limit) return;
    seen.add(id);
    out.push({ id, title, duration });
  };
  const walk = (o) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    const l = o.lockupViewModel;
    if (l && l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
      const len = (JSON.stringify(l).match(/"text":"(\d+:\d{2}(?::\d{2})?)"/) || [])[1] || "";
      add(l.contentId, l.metadata?.lockupMetadataViewModel?.title?.content || "", len);
    }
    const v = o.playlistVideoRenderer;
    if (v) add(v.videoId, (v.title?.runs || []).map((r) => r.text).join("") || v.title?.simpleText || "", v.lengthText?.simpleText || "");
    for (const k of Object.keys(o)) walk(o[k]);
  };
  walk(data);
  return out;
}

module.exports = { searchUrl, parseSearch, playlistUrl, parsePlaylist };
