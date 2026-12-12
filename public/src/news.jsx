// ── 📰 新聞 (scripts/news.js 每天 08:00 產生 public/data/news.json) ─────────────
function NewsView() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    fetch("/data/news.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(t("還沒有新聞資料")))))
      .then(setData)
      .catch((e) => setErr(String(e.message || e)));
  }, []);

  const box = { background: "#111827", border: "1px solid #1e293b", borderRadius: 12, padding: 16 };
  const sub = { fontSize: 11, color: "#64748b" };
  if (err) return <div style={{ ...box, marginBottom: 20, fontSize: 13, color: "#94a3b8" }}>{err}{t("。每天 08:00 自動產生；手動：")}<code>node scripts/news.js --no-push</code></div>;
  if (!data) return <div style={{ ...sub, marginBottom: 20 }}>{t("載入中…")}</div>;
  const days = (data.days || []).slice(0, 3); // 只看近三天
  const day = days[idx];
  if (!day) return <div style={{ ...box, marginBottom: 20, fontSize: 13, color: "#94a3b8" }}>{t("還沒有新聞。")}</div>;
  const time = new Date(day.generatedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });

  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
        {days.map((d, i) => (
          <button
            key={d.date}
            onClick={() => setIdx(i)}
            style={{
              fontFamily: "inherit", fontSize: 12, padding: "4px 10px", borderRadius: 6, cursor: "pointer",
              border: "1px solid " + (i === idx ? "#3b82f6" : "#334155"),
              background: i === idx ? "#1e3a8a" : "transparent", color: i === idx ? "#fff" : "#94a3b8",
            }}
          >
            {d.date.slice(5).replace("-", "/")} ({wdName(d.date)})
          </button>
        ))}
        <span style={{ ...sub, marginLeft: "auto" }}>{time} {t("整理 · Claude 摘要，點來源看原文")}</span>
      </div>


      {day.overview?.length > 0 && (
        <div style={{ ...box, marginBottom: 12, borderColor: "#1e3a8a", background: "#0b1530" }}>
          <div style={{ ...sub, fontWeight: 700, letterSpacing: 1, marginBottom: 8 }}>{t("今天最重要的事")}</div>
          {day.overview.map((o, i) => (
            <div key={i} style={{ fontSize: 15, fontWeight: 600, color: "#e2e8f0", lineHeight: 1.7 }}>
              <span style={{ color: "#60a5fa", marginRight: 8 }}>{i + 1}</span>{o}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
        {day.sections.map((sec) => (
          <div key={sec.name} style={box}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#cbd5e1", marginBottom: 10 }}>{sec.name}</div>
            {sec.stories.map((st, i) => (
              <div key={i} style={{ padding: "10px 0", borderTop: i ? "1px solid #1e293b" : "none" }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: "#f1f5f9", lineHeight: 1.5 }}>
                  {st.headline}
                  {st.tickers.map((t) => (
                    <span key={t} style={{ marginLeft: 6, fontSize: 11, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: "#422006", color: "#fbbf24", fontFamily: "'JetBrains Mono', monospace" }}>{t}</span>
                  ))}
                </div>
                {st.why && <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.6, marginTop: 3 }}>{st.why}</div>}
                {st.links.length > 0 && (
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 5 }}>
                    {st.links.map((l, j) => (
                      <a key={j} href={l.url} target="_blank" rel="noopener noreferrer" title={l.title}
                         style={{ fontSize: 11, color: "#60a5fa", textDecoration: "none" }}>
                        {l.source} ↗
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      {day.failedSources?.length > 0 && <div style={{ ...sub, marginTop: 8 }}>{t("⚠️ 這天抓不到：")}{day.failedSources.join("、")}</div>}
    </div>
  );
}
