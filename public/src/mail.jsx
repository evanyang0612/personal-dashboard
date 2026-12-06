// ── 📧 郵件 (資料 /api/mail；scripts/mail-watch.js 每 30 分鐘分級：🔴 馬上推、🟡 08:00 / 18:00 整理、⚪ 只在這裡) ──
function MailView() {
  const loaded = useJson("/api/mail", 5 * 60 * 1000);
  const [local, setLocal] = useState(null); // 按 ✅ 之後 server 回的最新資料
  const data = local || loaded;
  const [showGray, setShowGray] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [err, setErr] = useState(null);
  const mark = (id, done) => {
    setErr(null);
    fetch("/api/mail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: done ? "done" : "undo", id }) })
      .then((r) => r.json()).then((d) => (d.status === "ok" ? setLocal(d) : setErr(d.error))).catch((e) => setErr(e.message));
  };
  const sub = { fontSize: 11, color: "#64748b" };
  const box = { background: "#111827", border: "1px solid #1e293b", borderRadius: 12, padding: "12px 20px", marginBottom: 14 };
  if (!data) return <div style={sub}>{t("載入中…")}</div>;
  if (!data.items.length) return <div style={{ ...box, fontSize: 13, color: "#94a3b8" }}>{t("還沒有資料。每 30 分鐘會自動檢查個人 Gmail。")}</div>;
  const when = (ms) => {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const groups = [["red", t("🔴 要處理"), "#f87171"], ["yellow", t("🟡 值得知道"), "#fbbf24"], ["gray", t("⚪ 不重要"), "#64748b"]];
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ ...sub, marginBottom: 10 }}>
        {t("個人 Gmail 近 14 天 · 🔴 會馬上推 Telegram、🟡 每天 08:00 / 18:00 整理一次 · ↩️ = 你寄過信給對方 · 上次檢查 {at}", { at: data.lastRunAt ? when(data.lastRunAt) : "—" })}
      </div>
      {err && <div style={{ fontSize: 12, color: "#fca5a5", marginBottom: 8 }}>{err}</div>}
      {groups.map(([lv, name, color]) => {
        const all = data.items.filter((x) => x.level === lv);
        const done = all.filter((x) => x.handled);
        const rows = lv === "gray" ? all : all.filter((x) => !x.handled || showDone);
        if (lv === "gray" && !showGray) {
          return <div key={lv} style={{ ...sub, cursor: "pointer", marginBottom: 14 }} onClick={() => setShowGray(true)}>{t("⚪ 不重要 {n} 封（點開來看）", { n: rows.length })}</div>;
        }
        return (
          <div key={lv} style={box}>
            <div style={{ display: "flex", alignItems: "baseline", marginBottom: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color }}>{name}（{all.length - done.length}）</span>
              {lv !== "gray" && done.length > 0 && (
                <span style={{ ...sub, marginLeft: "auto", cursor: "pointer" }} onClick={() => setShowDone(!showDone)}>
                  {showDone ? t("隱藏已處理") : t("已處理 {n} 封（顯示）", { n: done.length })}
                </span>
              )}
            </div>
            {!rows.length && <div style={sub}>{t("沒有")}</div>}
            {rows.map((x) => (
              <div key={x.id} style={{ display: "flex", gap: 12, padding: "6px 0", borderTop: "1px solid #1e293b", alignItems: "baseline", opacity: x.handled ? 0.45 : 1 }}>
                <span style={{ ...sub, width: 76, flexShrink: 0 }}>{when(x.date)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: "#e2e8f0" }}>
                    {x.replied && <span title={t("你寄過信給對方")}>↩️ </span>}
                    <b>{x.from || x.fromAddr}</b>　{x.summary}
                  </div>
                  {x.action && <div style={{ fontSize: 12, color: "#fbbf24" }}>👉 {x.action}{x.due ? t("（期限 {d}）", { d: `${+x.due.slice(5, 7)}/${+x.due.slice(8, 10)}` }) : ""}</div>}
                  <div style={{ ...sub, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.subject}</div>
                </div>
                {x.link && <a href={x.link} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: "#60a5fa", textDecoration: "none", whiteSpace: "nowrap" }}>Gmail ↗</a>}
                {lv !== "gray" && (
                  <button onClick={() => mark(x.id, !x.handled)}
                    style={{ fontSize: 11, padding: "2px 8px", borderRadius: 4, border: "1px solid #334155", background: "transparent",
                      color: x.handled ? "#64748b" : "#4ade80", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>
                    {x.handled ? t("↺ 改回未處理") : t("✅ 已處理")}
                  </button>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

