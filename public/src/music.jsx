// ── 🎵 音樂 (YouTube 官方嵌入播放器，不用登入)：固定在右下角，切子頁不會中斷 ──
// 只放「❤️ 我的最愛」(server data/music.json) + 搜尋單曲；隨機播放設定存在這台瀏覽器。
// 縮小時影片移到畫面外 (刻意的選擇，違反 YouTube 嵌入規定，見 MusicBar 裡的註解)
const MUSIC_KEY = "dashboard.music.v1";
// 重新整理後接著聽：現在這首、播到第幾秒、接下來的歌 (只存在這台瀏覽器；讀不到就當沒有)
const RESUME_KEY = "dashboard.music.resume.v1";
const loadResume = () => { try { return JSON.parse(localStorage.getItem(RESUME_KEY)); } catch { return null; } };
const saveResume = (r) => { try { r ? localStorage.setItem(RESUME_KEY, JSON.stringify(r)) : localStorage.removeItem(RESUME_KEY); } catch {} };
const loadMusicPrefs = () => {
  try { return JSON.parse(localStorage.getItem(MUSIC_KEY)) || {}; } catch { return {}; }
};
const saveMusicPrefs = (p) => { try { localStorage.setItem(MUSIC_KEY, JSON.stringify(p)); } catch {} };
let ytApiPromise = null;
function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve) => {
      window.onYouTubeIframeAPIReady = () => resolve(window.YT);
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    });
  }
  return ytApiPromise;
}

function MusicBar() {
  const [prefs, setPrefs] = useState(loadMusicPrefs);
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false); // 第一次按播放才載入 YouTube (不拖慢面板)
  const [now, setNow] = useState(null); // 目前這首的標題
  const [playing, setPlaying] = useState(false);
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [queue, setQueueState] = useState([]); // 單曲待播清單
  const queueRef = useRef([]); // 播放器事件是建立時就綁好的，要用 ref 拿最新的待播清單
  const setQueue = (qs) => { queueRef.current = qs; setQueueState(qs); };
  const modeRef = useRef("list"); // "list" = 播歌單；"single" = 播單曲 (播完接待播清單)
  const [favs, setFavs] = useState([]); // ❤️ 我的最愛 (server data/music.json)
  const [favOpen, setFavOpen] = useState(true);
  const [albums, setAlbums] = useState([]); // 💿 專輯
  const [albumOpen, setAlbumOpen] = useState(null); // 展開曲目的專輯名稱
  const [nowId, setNowId] = useState(null);
  useEffect(() => {
    fetch("/api/music/favorites").then((r) => r.json()).then((d) => { if (d.status === "ok") { setFavs(d.favorites); setAlbums(d.albums || []); } }).catch(() => {});
  }, []);
  const favPost = (body) => fetch("/api/music/favorites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then((r) => r.json()).then((d) => { if (d.status === "ok") { setFavs(d.favorites); setAlbums(d.albums || []); } else setMsg(d.error); }).catch((e) => setMsg(e.message));
  const isFav = (id) => favs.some((f) => f.id === id);
  const toggleFav = (v) => favPost(isFav(v.id) ? { action: "remove", id: v.id } : { action: "add", video: v });
  const playerRef = useRef(null);
  const holder = useRef(null);
  const update = (p) => { const next = { ...prefs, ...p }; setPrefs(next); saveMusicPrefs(next); };

  // 記下聽到哪 (每 5 秒、暫停 / 換歌時、關頁前)
  const remember = (p = playerRef.current) => {
    if (!p?.getVideoData) return;
    const vd = p.getVideoData() || {};
    if (!vd.video_id) return;
    saveResume({ v: vd.video_id, title: vd.title || "", t: Math.floor(p.getCurrentTime?.() || 0), queue: queueRef.current, at: Date.now() });
  };
  useEffect(() => {
    const t = setInterval(() => { if (playerRef.current?.getPlayerState?.() === 1) remember(); }, 5000);
    const bye = () => remember();
    window.addEventListener("beforeunload", bye);
    return () => { clearInterval(t); window.removeEventListener("beforeunload", bye); };
  }, []);
  // 開頁時接回上次那首：停在同一個位置 (瀏覽器不准沒點擊就出聲，要按 ▶ 才會播)
  useEffect(() => {
    const r = loadResume();
    if (!r?.v) return;
    modeRef.current = "single";
    setNow(r.title || null);
    setNowId(r.v);
    setQueue(Array.isArray(r.queue) ? r.queue : []);
    setMsg(r.t > 5 ? t("上次聽到 {at}，按 ▶ 接著聽", { at: `${Math.floor(r.t / 60)}:${String(r.t % 60).padStart(2, "0")}` }) : null);
    withPlayer((p) => p.cueVideoById({ videoId: r.v, startSeconds: Math.max(0, r.t - 2) }), { show: false });
  }, []);

  // 播放器只建一次；之後歌單 / 單曲都用同一個。show:false = 不要自動展開 (開頁接回上次那首時)
  const withPlayer = (fn, { show = true } = {}) => {
    setStarted(true);
    if (show) setOpen(true);
    loadYouTubeApi().then((YT) => {
      if (playerRef.current) return fn(playerRef.current);
      playerRef.current = new YT.Player(holder.current, {
        width: "200", height: "200", // YouTube 嵌入規定的最小尺寸
        playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: (e) => fn(e.target),
          // 有些影片不允許嵌入 (錯誤 101 / 150) → 跳過
          onError: (e) => {
            setMsg(t("有一首不能在外部播放，已跳過（{code}）", { code: e.data }));
            playNextQueued(e.target);
          },
          onStateChange: (e) => {
            setPlaying(e.data === YT.PlayerState.PLAYING);
            if (e.data === YT.PlayerState.PLAYING) setMsg(null);
            const vd = e.target.getVideoData?.() || {};
            if (vd.title) setNow(vd.title);
            if (vd.video_id) setNowId(vd.video_id);
            if (e.data === YT.PlayerState.ENDED) {
              if (!queueRef.current.length) saveResume(null); // 全部播完：下次開頁不用接
              playNextQueued(e.target);
            } else if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.PLAYING) remember(e.target);
          },
        },
      });
    });
  };
  const playNextQueued = (p) => {
    const [next, ...rest] = queueRef.current;
    setQueue(rest);
    if (next) { p.loadVideoById(next.id); setNow(next.title); }
  };
  const playSong = (v, fromFavs = false) => {
    modeRef.current = "single";
    if (!fromFavs) update({ current: null });
    setMsg(null);
    withPlayer((p) => { p.loadVideoById(v.id); setNow(v.title); });
  };
  // ❤️ 我的最愛：照順序 (隨機開就打亂) 播第一首，其他排進待播
  const playFavs = () => {
    if (!favs.length) return setMsg(t("最愛還是空的 — 搜尋歌曲後按 ❤️ 加進來"));
    const list = prefs.shuffle ? [...favs].sort(() => Math.random() - 0.5) : favs;
    const [first, ...rest] = list;
    setQueue(rest);
    playSong(first, true);
    update({ current: "__favs" });
  };
  // 💿 專輯：照曲序 (隨機開就打亂)，從第 from 首開始播，後面的排進待播
  const playAlbum = (a, from = 0) => {
    const rest = a.tracks.slice(from + 1);
    setQueue(prefs.shuffle && from === 0 ? [...a.tracks].sort(() => Math.random() - 0.5).slice(1) : rest);
    const first = prefs.shuffle && from === 0 ? null : a.tracks[from];
    playSong(first || a.tracks[0], true);
    update({ current: "album:" + a.name });
  };
  const enqueue = (v) => {
    if (!started || modeRef.current !== "single") return playSong(v); // 還沒在播單曲 → 直接播
    setQueue([...queueRef.current, v]);
  };
  const search = (e) => {
    e.preventDefault();
    if (!q.trim()) return;
    setSearching(true);
    fetch("/api/music/search?q=" + encodeURIComponent(q.trim())).then((r) => r.json())
      .then((d) => (d.status === "ok" ? setResults(d.items) : setMsg(t("搜尋失敗：{e}", { e: d.error }))))
      .catch((err) => setMsg(t("搜尋失敗：{e}", { e: err.message }))).finally(() => setSearching(false));
  };
  const ctl = (fn) => playerRef.current && fn(playerRef.current);
  const jumpTo = (i) => {
    const v = queueRef.current[i];
    if (!v) return;
    setQueue(queueRef.current.slice(i + 1));
    ctl((p) => { p.loadVideoById(v.id); setNow(v.title); });
  };
  const rowHover = { onMouseEnter: (e) => (e.currentTarget.style.background = "#1e293b"), onMouseLeave: (e) => (e.currentTarget.style.background = "transparent") };

  const btn = { fontFamily: "inherit", fontSize: 12, padding: "4px 10px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", cursor: "pointer" };
  const toggleShuffle = () => {
    const v = !prefs.shuffle;
    update({ shuffle: v });
    if (v && queueRef.current.length) setQueue([...queueRef.current].sort(() => Math.random() - 0.5)); // 打亂還沒播的
  };
  const label = !started ? t("音樂") : prefs.current === "__favs" ? t("❤️ 我的最愛")
    : String(prefs.current || "").startsWith("album:") ? "💿 " + prefs.current.slice(6) : t("單曲");

  // 版面：展開 = 左邊 200×200 影片，右邊歌名和按鈕。
  // 縮小 = 右下角一條小播放列 (歌名 + 播放鍵)，影片移到畫面外；還沒開始播時縮小 = 一顆「🎵 音樂」按鈕。
  return (
    <div style={{ position: "fixed", right: 16, bottom: 16, zIndex: 50, width: open ? 560 : "auto", maxWidth: "calc(100vw - 32px)",
      background: "#0f172a", border: "1px solid #334155", borderRadius: 12, boxShadow: "0 8px 30px #0008", padding: !open ? (started ? "6px 8px" : 0) : 12 }}>
      {!started && !open ? (
        <button onClick={() => setOpen(true)} style={{ ...btn, border: "none", background: "transparent", padding: "10px 14px", fontSize: 13 }}>{t("🎵 音樂")}</button>
      ) : (
        <>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            {/* 縮小時影片移到畫面外、音樂繼續播 (刻意的)。注意：這違反 YouTube 嵌入播放器規定 (播放時要看得到、
                至少 200×200)；哪天 YouTube 偵測到、播放器失效，原因就是這裡。 */}
            <div style={open
              ? { width: 200, height: 200, flexShrink: 0, borderRadius: 8, overflow: "hidden", background: "#000", display: started ? "block" : "none" }
              : { position: "fixed", left: -10000, top: 0, width: 200, height: 200 }}>
              <div ref={holder} />
            </div>
            {!open && (
              // 收起來：一行就好 — 歌名 + 播放 / 下一首 + 展開
              <div style={{ display: "flex", alignItems: "center", gap: 6, maxWidth: 300 }}>
                <span title={now || ""} style={{ minWidth: 0, maxWidth: 190, fontSize: 12, color: playing ? "#4ade80" : "#cbd5e1",
                  whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>♪ {now || t("音樂")}</span>
                <button style={{ ...btn, padding: "2px 8px" }} onClick={() => ctl((p) => (playing ? p.pauseVideo() : p.playVideo()))}
                  title={playing ? t("暫停") : msg || t("播放")}>{playing ? "⏸" : "▶"}</button>
                <button style={{ ...btn, padding: "2px 8px" }} onClick={() => ctl((p) => playNextQueued(p))} title={t("下一首")}>⏭</button>
                <button onClick={() => setOpen(true)} style={{ ...btn, padding: "2px 8px" }} title={t("展開")}>▴</button>
              </div>
            )}
            {open && (
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <b style={{ fontSize: 13, color: "#e2e8f0" }}>🎵 {label}</b>
                <button onClick={() => setOpen(!open)} style={{ ...btn, marginLeft: "auto", padding: "2px 8px" }} title={open ? t("縮小") : t("展開")}>{open ? "▾" : "▴"}</button>
              </div>
              {now && (
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: playing ? "#4ade80" : "#94a3b8", lineHeight: 1.4,
                    display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }} title={now}>♪ {now}</span>
                  {nowId && (
                    <button style={{ ...btn, padding: "2px 7px" }} title={isFav(nowId) ? t("從最愛移除") : t("加到最愛")}
                      onClick={() => toggleFav({ id: nowId, title: now, channel: "", duration: "" })}>{isFav(nowId) ? "❤️" : "🤍"}</button>
                  )}
                </div>
              )}
              {started && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button style={btn} onClick={() => ctl((p) => p.seekTo(0, true))} title={t("從頭播")}>⏮</button>
                  <button style={btn} onClick={() => ctl((p) => (playing ? p.pauseVideo() : p.playVideo()))}>{playing ? "⏸" : "▶"}</button>
                  <button style={btn} onClick={() => ctl((p) => playNextQueued(p))} title={t("下一首")}>⏭</button>
                  <button style={{ ...btn, color: prefs.shuffle ? "#4ade80" : "#64748b" }} onClick={toggleShuffle} title={t("隨機播放")}>🔀</button>
                </div>
              )}
              {open && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button onClick={playFavs} style={{ ...btn, flex: 1, textAlign: "left", background: prefs.current === "__favs" && started ? "#831843" : "#3b0a24", border: "1px solid #9d174d" }}>
                    {t("❤️ 我的最愛（{n} 首）", { n: favs.length })}{prefs.shuffle ? " · " + t("隨機") : ""}
                  </button>
                  <button style={{ ...btn, padding: "2px 8px" }} onClick={() => setFavOpen(!favOpen)} title={t("編輯最愛")}>{favOpen ? "▴" : "✎"}</button>
                </div>
              )}
              {open && (
                <form onSubmit={search} style={{ display: "flex", gap: 6 }}>
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("找歌：大海、我的未來不是夢…")}
                    style={{ flex: 1, minWidth: 0, fontFamily: "inherit", fontSize: 12, padding: "5px 8px", borderRadius: 6, border: "1px solid #334155", background: "#0b1220", color: "#e2e8f0" }} />
                  <button type="submit" style={btn} disabled={searching}>{searching ? "…" : "🔍"}</button>
                </form>
              )}
              {open && !started && <div style={{ fontSize: 11, color: "#64748b" }}>{t("點「❤️ 我的最愛」，或搜尋一首歌開始播")}</div>}
            </div>
            )}
          </div>

          {open && results && (
            <div style={{ maxHeight: 220, overflowY: "auto", marginTop: 10, borderTop: "1px solid #1e293b", paddingTop: 6 }}>
              <div style={{ display: "flex", fontSize: 11, color: "#64748b", marginBottom: 2 }}>
                <span>{results.length ? t("{n} 首 · 🤍 加最愛 · ▶ 現在播 · ＋ 排隊", { n: results.length }) : t("找不到")}</span>
                <span style={{ marginLeft: "auto", cursor: "pointer" }} onClick={() => setResults(null)}>{t("關閉 ✕")}</span>
              </div>
              {results.map((v) => (
                <div key={v.id} style={{ display: "flex", gap: 6, alignItems: "center", padding: "3px 0" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, color: "#e2e8f0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={v.title}>{v.title}</div>
                    <div style={{ fontSize: 10, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{v.channel} · {v.duration}</div>
                  </div>
                  <button style={{ ...btn, padding: "2px 7px" }} onClick={() => toggleFav(v)} title={isFav(v.id) ? t("從最愛移除") : t("加到最愛")}>{isFav(v.id) ? "❤️" : "🤍"}</button>
                  <button style={{ ...btn, padding: "2px 7px" }} onClick={() => playSong(v)} title={t("現在播")}>▶</button>
                  <button style={{ ...btn, padding: "2px 7px" }} onClick={() => enqueue(v)} title={t("加到待播清單")}>＋</button>
                </div>
              ))}
            </div>
          )}
          {open && favOpen && (
            <div style={{ maxHeight: 220, overflowY: "auto", marginTop: 10, borderTop: "1px solid #1e293b", paddingTop: 6 }}>
              <div style={{ fontSize: 11, color: "#64748b", marginBottom: 2 }}>{t("❤️ 我的最愛")} · <b style={{ color: "#94a3b8" }}>{t("點歌名直接播那首")}</b>{t("（後面的接著播）· ↑↓ 排順序 · ✕ 移除")}</div>
              {!favs.length && <div style={{ fontSize: 11, color: "#64748b" }}>{t("還沒有歌。搜尋後按 🤍 加進來。")}</div>}
              {favs.map((f, i) => (
                <div key={f.id} {...rowHover} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12, color: f.id === nowId ? "#4ade80" : "#cbd5e1", padding: "3px 4px", borderRadius: 4 }}>
                  <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer" }} title={t("{s}（點一下播這首）", { s: f.title })}
                    onClick={() => { setQueue(favs.slice(i + 1)); playSong(f, true); update({ current: "__favs" }); }}>
                    {f.id === nowId && playing ? "🔊" : `${i + 1}.`} {f.title}
                  </span>
                  <span style={{ cursor: "pointer", color: "#64748b" }} onClick={() => favPost({ action: "move", id: f.id, dir: -1 })} title={t("上移")}>↑</span>
                  <span style={{ cursor: "pointer", color: "#64748b" }} onClick={() => favPost({ action: "move", id: f.id, dir: 1 })} title={t("下移")}>↓</span>
                  <span style={{ cursor: "pointer", color: "#64748b" }} onClick={() => favPost({ action: "remove", id: f.id })} title={t("移除")}>✕</span>
                </div>
              ))}
            </div>
          )}
          {open && albums.length > 0 && (
            <div style={{ marginTop: 10, borderTop: "1px solid #1e293b", paddingTop: 6 }}>
              <div style={{ fontSize: 11, color: "#64748b", marginBottom: 4 }}>{t("💿 專輯 · ▶ 整張播 · 點專輯名看曲目")}</div>
              {albums.map((a) => {
                const on = prefs.current === "album:" + a.name && started;
                return (
                  <div key={a.name}>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 3 }}>
                      <button onClick={() => playAlbum(a)} style={{ ...btn, padding: "2px 8px", background: on ? "#1e3a8a" : "#1e293b" }} title={t("整張播")}>{on && playing ? "🔊" : "▶"}</button>
                      <span {...rowHover} onClick={() => setAlbumOpen(albumOpen === a.name ? null : a.name)}
                        style={{ flex: 1, fontSize: 12, color: on ? "#93c5fd" : "#e2e8f0", cursor: "pointer", padding: "2px 4px", borderRadius: 4 }}>
                        {a.name}{a.year ? `（${a.year}）` : ""} <span style={{ color: "#64748b" }}>· {t("{n} 首", { n: a.tracks.length })} {albumOpen === a.name ? "▴" : "▾"}</span>
                      </span>
                      <span style={{ cursor: "pointer", color: "#64748b", fontSize: 12 }} onClick={() => favPost({ action: "moveAlbum", name: a.name, dir: -1 })} title={t("上移")}>↑</span>
                      <span style={{ cursor: "pointer", color: "#64748b", fontSize: 12 }} onClick={() => favPost({ action: "removeAlbum", name: a.name })} title={t("移除這張專輯")}>✕</span>
                    </div>
                    {albumOpen === a.name && (
                      <div style={{ margin: "0 0 6px 34px", maxHeight: 200, overflowY: "auto" }}>
                        {a.tracks.map((tr, i) => (
                          <div key={tr.id} {...rowHover} onClick={() => playAlbum(a, i)} title={t("{s}（點一下從這首開始播）", { s: tr.title })}
                            style={{ display: "flex", gap: 6, fontSize: 12, color: tr.id === nowId ? "#4ade80" : "#cbd5e1", cursor: "pointer", padding: "2px 4px", borderRadius: 4 }}>
                            <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{tr.id === nowId && playing ? "🔊" : `${i + 1}.`} {tr.title}</span>
                            <span style={{ color: "#64748b", fontSize: 11 }}>{tr.duration}</span>
                            <span style={{ color: isFav(tr.id) ? "#f472b6" : "#475569" }} title={isFav(tr.id) ? t("從最愛移除") : t("加到最愛")}
                              onClick={(e) => { e.stopPropagation(); toggleFav({ id: tr.id, title: tr.title, channel: "", duration: tr.duration }); }}>{isFav(tr.id) ? "❤️" : "🤍"}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {open && queue.length > 0 && (
            <div style={{ marginTop: 10, borderTop: "1px solid #1e293b", paddingTop: 6, maxHeight: 140, overflowY: "auto" }}>
              <div style={{ fontSize: 11, color: "#64748b" }}>{t("接下來（{n}）· 點歌名直接跳過去", { n: queue.length })}</div>
              {queue.map((v, i) => (
                <div key={v.id + i} {...rowHover} style={{ display: "flex", gap: 6, fontSize: 12, color: "#94a3b8", alignItems: "center", padding: "2px 4px", borderRadius: 4 }}>
                  <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer" }} title={t("{s}（點一下跳到這首）", { s: v.title })}
                    onClick={() => jumpTo(i)}>{i + 1}. {v.title}</span>
                  <span style={{ cursor: "pointer", color: "#64748b" }} onClick={() => setQueue(queue.filter((_, j) => j !== i))}>✕</span>
                </div>
              ))}
            </div>
          )}
          {open && msg && <div style={{ fontSize: 11, color: "#fbbf24", marginTop: 6 }}>{msg}</div>}
        </>
      )}
    </div>
  );
}

