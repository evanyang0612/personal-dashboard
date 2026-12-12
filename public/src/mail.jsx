// ── 📧 郵件 (資料 /api/mail；scripts/mail-watch.js 每 30 分鐘分級：不推 Telegram；每天 08:00 把前一天的信自動標已處理) ──
function MailView() {
  const data = useJson("/api/mail", 5 * 60 * 1000);
  const [idx, setIdx] = useState(0);
  const [showGray, setShowGray] = useState(false);
  const box = { background: "#111827", border: "1px solid #1e293b", borderRadius: 12, padding: 16 };
  const sub = { fontSize: 11, color: "#64748b" };
  if (!data) return <div style={{ ...sub, marginBottom: 20 }}>{t("載入中…")}</div>;
  const days = (data.days || []).slice(0, 3); // 只看近三天，太多很亂
  const day = days[Math.min(idx, days.length - 1)];
  if (!day) return <div style={{ ...box, marginBottom: 20, fontSize: 13, color: "#94a3b8" }}>{t("還沒有資料。每 30 分鐘會自動檢查個人 Gmail。")}</div>;
  const hm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const md = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;

  const Mail = ({ x, first }) => (
    <div style={{ padding: "10px 0", borderTop: first ? "none" : "1px solid #1e293b" }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#f1f5f9", lineHeight: 1.5 }}>
        {x.replied && <span title={t("你寄過信給對方")}>↩️ </span>}{x.summary}
      </div>
      {x.action && <div style={{ fontSize: 13, color: "#fbbf24", lineHeight: 1.6, marginTop: 3 }}>👉 {x.action}{x.due ? t("（期限 {d}）", { d: md(x.due) }) : ""}</div>}
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", marginTop: 4 }}>
        <span style={{ ...sub, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{hm(x.date)} · {x.from || x.fromAddr} · {x.subject}</span>
        {x.link && <a href={x.link} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: "#60a5fa", textDecoration: "none", whiteSpace: "nowrap", marginLeft: "auto" }}>Gmail ↗</a>}
      </div>
    </div>
  );
  const sections = [["red", t("🔴 要處理")], ["yellow", t("🟡 值得知道")]].filter(([k]) => day[k].length);

  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
        {days.map((d, i) => (
          <button key={d.date} onClick={() => { setIdx(i); setShowGray(false); }}
            style={{ fontFamily: "inherit", fontSize: 12, padding: "4px 10px", borderRadius: 6, cursor: "pointer",
              border: "1px solid " + (d === day ? "#3b82f6" : "#334155"),
              background: d === day ? "#1e3a8a" : "transparent", color: d === day ? "#fff" : "#94a3b8" }}>
            {d.date.slice(5).replace("-", "/")} ({wdName(d.date)}){d.red.length ? ` · 🔴${d.red.length}` : ""}
          </button>
        ))}
        <span style={{ ...sub, marginLeft: "auto" }}>{t("個人 Gmail · Claude 摘要，每 30 分鐘檢查 · 上次 {at}", { at: data.lastRunAt ? hm(data.lastRunAt) : "—" })}</span>
      </div>

      {day.top.length > 0 && (
        <div style={{ ...box, marginBottom: 12, borderColor: "#1e3a8a", background: "#0b1530" }}>
          <div style={{ ...sub, fontWeight: 700, letterSpacing: 1, marginBottom: 8 }}>{t("今天最重要的事")}</div>
          {day.top.map((x, i) => (
            <div key={x.id} style={{ fontSize: 15, fontWeight: 600, color: "#e2e8f0", lineHeight: 1.7 }}>
              <span style={{ color: "#60a5fa", marginRight: 8 }}>{i + 1}</span>{x.summary}
              {x.due && <span style={{ fontSize: 12, color: "#fbbf24", marginLeft: 8 }}>{t("（期限 {d}）", { d: md(x.due) })}</span>}
            </div>
          ))}
        </div>
      )}

      {sections.length > 0 ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
          {sections.map(([k, name]) => (
            <div key={k} style={box}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#cbd5e1", marginBottom: 10 }}>{name}（{day[k].length}）</div>
              {day[k].map((x, i) => <Mail key={x.id} x={x} first={i === 0} />)}
            </div>
          ))}
        </div>
      ) : <div style={{ ...box, fontSize: 13, color: "#94a3b8" }}>{t("這天沒有重要的信")}</div>}

      {day.gray.length > 0 && (showGray ? (
        <div style={{ ...box, marginTop: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#64748b", marginBottom: 10, cursor: "pointer" }} onClick={() => setShowGray(false)}>{t("⚪ 不重要")}（{day.gray.length}）</div>
          {day.gray.map((x, i) => <Mail key={x.id} x={x} first={i === 0} />)}
        </div>
      ) : (
        <div style={{ ...sub, cursor: "pointer", marginTop: 10 }} onClick={() => setShowGray(true)}>{t("⚪ 不重要 {n} 封（點開來看）", { n: day.gray.length })}</div>
      ))}
    </div>
  );
}
