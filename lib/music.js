/*
  我的最愛歌單 (面板 🎵 播放器) — 純函式
  ======================================
  存在 data/music.json { favorites: [{ id, title, channel, duration }] }，只由 server 的 /api/music/favorites 寫。
*/

const MAX = 500;
const ID = /^[\w-]{1,20}$/;

function apply(list, body) {
  const favs = Array.isArray(list) ? list : [];
  if (body.action === "add") {
    const x = body.video || {};
    if (!ID.test(String(x.id || ""))) throw new Error("影片 id 不對");
    if (favs.some((f) => f.id === x.id)) return favs;
    if (favs.length >= MAX) throw new Error(`最愛最多 ${MAX} 首`);
    return [...favs, { id: x.id, title: String(x.title || "").slice(0, 200), channel: String(x.channel || "").slice(0, 100), duration: String(x.duration || "").slice(0, 10) }];
  }
  if (body.action === "remove") return favs.filter((f) => f.id !== body.id);
  if (body.action === "move") {
    const i = favs.findIndex((f) => f.id === body.id);
    const j = i + (body.dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= favs.length) return favs;
    const out = [...favs];
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  }
  throw new Error("action 必須是 add / remove / move");
}

// 搜尋結果挑「原唱官方版」：唱片公司 / 官方頻道加分，翻唱、現場、伴奏、合輯扣分
function pickBest(items) {
  if (!items?.length) return null;
  const score = (x) => {
    const t = `${x.title} ${x.channel}`;
    let s = 0;
    if (/滾石|ROCK RECORDS/i.test(x.channel)) s += 6; // 唱片公司官方 > 官方 MV 頻道
    if (/Timeless|Tom Chang|張雨生/i.test(x.channel)) s += 3;
    if (/official|官方|MV/i.test(t)) s += 2;
    if (/翻唱|cover|live|現場|伴奏|karaoke|卡拉|聯唱|合輯|精選|串燒/i.test(t)) s -= 6;
    return s;
  };
  return [...items].sort((a, b) => score(b) - score(a))[0];
}

// ── 💿 專輯：曲目在加入時抓一次存起來 (不是每次即時讀播放清單)，播放時照曲序排進待播 ──
function applyAlbum(list, body) {
  const albums = Array.isArray(list) ? list : [];
  const name = String(body.name || "").trim().slice(0, 100);
  if (body.action === "addAlbum") {
    const tracks = (body.tracks || []).filter((t) => ID.test(String(t.id || ""))).slice(0, 100)
      .map((t) => ({ id: t.id, title: String(t.title || "").slice(0, 200), duration: String(t.duration || "").slice(0, 10) }));
    if (!name) throw new Error("專輯要有名稱");
    if (!tracks.length) throw new Error("抓不到這張專輯的曲目");
    const entry = { name, year: body.year ?? null, tracks };
    const i = albums.findIndex((a) => a.name === name);
    return i >= 0 ? albums.map((a, j) => (j === i ? entry : a)) : [...albums, entry];
  }
  if (body.action === "removeAlbum") return albums.filter((a) => a.name !== name);
  if (body.action === "moveAlbum") {
    const i = albums.findIndex((a) => a.name === name);
    const j = i + (body.dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= albums.length) return albums;
    const out = [...albums];
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  }
  throw new Error("action 必須是 addAlbum / removeAlbum / moveAlbum");
}

// 影片標題 → 歌名：《》〈〉【】裡面的優先；否則拿掉歌手、官方、MV、歌詞等字樣
function cleanTrackTitle(t) {
  const s = String(t || "");
  const m = s.match(/[《〈【]([^》〉】]+)[》〉】]/);
  if (m) return m[1].trim();
  return s.replace(/張雨生|Tom Chang/gi, "")
    .replace(/[(（][^)）]*(official|官方|MV|歌詞|lyric|完整)[^)）]*[)）]/gi, "")
    .replace(/official|官方|完整版|MV|動態歌詞(影片)?|lyric video/gi, "")
    .replace(/^[\s\-–—|:：]+|[\s\-–—|:：]+$/g, "").trim() || s.trim();
}

module.exports = { apply, applyAlbum, cleanTrackTitle, pickBest, MAX };
