// ── 📜 名言佳句：內建 (public/quotes.js) + 自己加的 (/api/quotes，存 data/quotes.json) ──
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// 全部句子 (自己加的排最後，帶 mine: true；刪掉的內建句子不列)；每天一句從這份裡挑
// saved = /api/quotes 的回應 { items, hidden }；內建句子的 key = 中文原文 (沒有就英文)
const quoteKey = (q) => q.zh || q.en;
const allQuotes = (saved) => {
  const hidden = new Set(saved?.hidden || []);
  return [...(window.QUOTES || []).filter((q) => !hidden.has(quoteKey(q))), ...(saved?.items || []).map((q) => ({ ...q, mine: true }))];
};
// 分組：老子 / 莊子 / 其他 / 我加的
const QUOTE_GROUPS = [["laozi", tk("老子《道德經》")], ["zhuangzi", tk("莊子")], ["carnegie", tk("卡內基")], ["other", tk("其他")], ["mine", tk("我加的")]];
const quoteGroup = (q) => (q.mine ? "mine" : q.by?.startsWith("老子") ? "laozi" : q.by?.includes("莊子") ? "zhuangzi" : q.by?.startsWith("卡內基") ? "carnegie" : "other");
// 介面語言決定顯示哪個版本；自己加的只有原文
const quoteText = (q) => (LANG === "zh" ? q.zh || q.en : q.en || q.zh);
const quoteBy = (q) => (LANG === "zh" || q.mine ? q.by : q.byEn);
// 古文的白話翻譯 (只有中文介面顯示；英文介面的 en 本身就是翻譯)
const quotePlain = (q) => (LANG === "zh" ? q.plain : null);
const QUOTE_FONT = "'Noto Serif TC', 'Songti TC', Georgia, serif";

function QuotesView() {
  const [mine, setMine] = useState(null);
  const [text, setText] = useState("");
  const [by, setBy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => {
    fetch("/api/quotes").then((r) => r.json()).then((d) => d.status === "ok" && setMine(d)).catch(() => setMine({}));
  }, []);
  const post = (body) => {
    setErr(null);
    setBusy(true);
    return fetch("/api/quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then((d) => { if (d.status === "ok") { setMine(d); return true; } setErr(d.error); return false; })
      .catch((e) => { setErr(e.message); return false; })
      .finally(() => setBusy(false));
  };
  const submit = (e) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    post({ action: "add", text, by }).then((ok) => { if (ok) { setText(""); setBy(""); } });
  };

  const list = allQuotes(mine);
  const field = { fontFamily: "inherit", fontSize: 13, padding: "6px 9px", borderRadius: 6, border: "1px solid #334155", background: "#0b1220", color: "#e2e8f0" };
  const sub = { fontSize: 12, color: "#64748b" };

  return (
    <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: "14px 22px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 }}>
        <span style={{ fontSize: 14, color: "#e2e8f0", fontWeight: 700 }}>{t("📜 名言佳句")}</span>
        <span style={sub}>{t("{n} 句 · 主面板每天換一句", { n: list.length })}</span>
        {mine?.hidden?.length > 0 && (
          <button disabled={busy} onClick={() => window.confirm(t("把刪掉的 {n} 句內建名言加回來？", { n: mine.hidden.length })) && post({ action: "restore" })}
            style={{ marginLeft: "auto", fontSize: 11, border: "none", background: "transparent", color: "#64748b", cursor: "pointer", fontFamily: "inherit" }}>
            {t("已刪 {n} 句內建的 · 復原", { n: mine.hidden.length })}
          </button>
        )}
      </div>

      <form onSubmit={submit} style={{ display: "flex", gap: 8, margin: "10px 0 6px", flexWrap: "wrap" }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("新增一句…")} style={{ ...field, flex: 3, minWidth: 220 }} />
        <input value={by} onChange={(e) => setBy(e.target.value)} placeholder={t("出處 (可不填)")} style={{ ...field, flex: 1, minWidth: 120 }} />
        <button type="submit" disabled={busy || !text.trim()}
          style={{ ...field, cursor: "pointer", background: "#1d4ed8", border: "none", opacity: busy || !text.trim() ? 0.5 : 1 }}>{t("新增")}</button>
      </form>
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}

      {QUOTE_GROUPS.map(([g, name]) => {
        const rows = list.filter((q) => quoteGroup(q) === g);
        if (!rows.length) return null;
        return (
          <div key={g} style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600, marginBottom: 2 }}>{t(name)}</div>
            {rows.map((q, i) => (
              <div key={q.id || `${g}${i}`} style={{ display: "flex", alignItems: "baseline", gap: 12, padding: "10px 0", borderTop: "1px solid #1e293b" }}>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: 15, lineHeight: 1.7, color: "#e2e8f0", fontFamily: QUOTE_FONT }}>{quoteText(q)}</span>
                  {quotePlain(q) && <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.7, marginTop: 3 }}>{quotePlain(q)}</div>}
                </div>
                <span style={{ ...sub, whiteSpace: "nowrap" }}>{quoteBy(q) ? `— ${quoteBy(q).replace(/^老子/, "").replace(/^《莊子・(.+)》$/, "$1") || quoteBy(q)}` : ""}</span>
                <button disabled={busy} title={t("刪除")}
                  onClick={() => window.confirm(t("刪除這句？")) && post(q.mine ? { action: "remove", id: q.id } : { action: "hide", key: quoteKey(q) })}
                  style={{ fontSize: 11, padding: "1px 7px", borderRadius: 4, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer" }}>✕</button>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
