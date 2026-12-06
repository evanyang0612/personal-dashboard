// ── 🇯🇵 永住申請檢查表：文件清單在 public/residency.js，打勾/取得日/備註存 data/residency.json (/api/residency) ──
// 文件名稱是入管的日文正式名稱，說明是中文資料值 (不走翻譯)；介面文字走 t()
const RES_TRACK_LABEL = { spouse: tk("配偶者 (結婚 3 年・在日 1 年)"), std: tk("一般 (在日 10 年・就勞 5 年)"), hsp70: tk("高度人材 70 分・滿 3 年"), hsp80: tk("高度人材 80 分・滿 1 年") };
const RES_GROUP_LABEL = {
  apply: tk("申請書・本人"), job: tk("工作"), tax: tk("稅金"), social: tk("年金・健保"),
  guarantor: tk("身元保證"), points: tk("高度人材積分"), other: tk("其他"),
  spouseDocs: tk("配偶者要準備的"), marriage: tk("婚姻真實性 (工作簽轉永住時可能要)"),
};

function ResidencyNote({ value, onSave, disabled }) {
  const [v, setV] = useState(value || "");
  useEffect(() => setV(value || ""), [value]);
  return (
    <input value={v} disabled={disabled} placeholder={t("備註…")} onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== (value || "") && onSave(v)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
      style={{ fontFamily: "inherit", fontSize: 12, padding: "3px 7px", borderRadius: 5, border: "1px solid #1e293b", background: "transparent", color: "#cbd5e1", width: "100%", marginTop: 4 }} />
  );
}

function ResidencyView() {
  const R = window.RESIDENCY;
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => {
    fetch("/api/residency").then((r) => r.json()).then((d) => d.status === "ok" && setSt(d)).catch((e) => setErr(e.message));
  }, []);
  const post = (body) => {
    setErr(null);
    setBusy(true);
    return fetch("/api/residency", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then((d) => (d.status === "ok" ? setSt(d) : setErr(d.error)))
      .catch((e) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  if (!st) return <div style={{ color: "#64748b", fontSize: 13, padding: 16 }}>{err || t("載入中…")}</div>;

  const track = st.track || "std";
  const docs = R.docsFor(track);
  const item = (id) => st.items[id] || {};
  const doneN = docs.filter((d) => item(d.id).done).length;
  const today = todayIso();
  const sub = { fontSize: 12, color: "#64748b" };

  return (
    <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: "14px 22px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, color: "#e2e8f0", fontWeight: 700 }}>{t("🇯🇵 永住申請文件")}</span>
        <span style={sub}>{t("已備齊 {n} / {total}", { n: doneN, total: docs.length })}</span>
      </div>
      <div style={{ display: "flex", gap: 6, margin: "10px 0 4px", flexWrap: "wrap" }}>
        {Object.keys(R.TRACKS).map((k) => (
          <button key={k} disabled={busy} onClick={() => k !== track && post({ action: "track", track: k })}
            style={{ fontFamily: "inherit", fontSize: 12, padding: "4px 10px", borderRadius: 6, cursor: "pointer",
              border: `1px solid ${k === track ? "#3b82f6" : "#334155"}`, background: k === track ? "#1e3a8a" : "transparent", color: "#e2e8f0" }}>
            {t(RES_TRACK_LABEL[k])}
          </button>
        ))}
      </div>
      <div style={{ ...sub, lineHeight: 1.6 }}>
        {t("⚠️ 入管官網擋自動讀取，這份是照行政書士的整理寫的；送件前請用官網的「提出書類チェックシート」再對一次。標「待確認」的是官方是否必附還不確定。")}
      </div>
      {err && <div style={{ fontSize: 12, color: "#fca5a5", marginTop: 6 }}>{err}</div>}

      {R.DOC_GROUPS.map(([g]) => {
        const rows = docs.filter((d) => d.group === g);
        if (!rows.length) return null;
        return (
          <div key={g} style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600, marginBottom: 2 }}>{t(RES_GROUP_LABEL[g])}</div>
            {rows.map((d) => {
              const it = item(d.id);
              const stale = R.isStale(d, it.date, today);
              return (
                <div key={d.id} style={{ display: "flex", gap: 10, padding: "9px 0", borderTop: "1px solid #1e293b", alignItems: "flex-start" }}>
                  <input type="checkbox" checked={!!it.done} disabled={busy} onChange={(e) => post({ action: "update", id: d.id, done: e.target.checked })}
                    style={{ marginTop: 4, cursor: "pointer" }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: it.done ? "#64748b" : "#e2e8f0" }}>
                      {R.docName(d, track)}
                      {d.check && <span style={{ marginLeft: 8, fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "#422006", color: "#fbbf24" }}>{t("待確認")}</span>}
                      {d.fresh && <span style={{ marginLeft: 6, fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "#1e293b", color: "#94a3b8" }}>{t("3 個月內")}</span>}
                    </div>
                    <div style={{ ...sub, marginTop: 2 }}>📍 {d.where}{R.docNote(d, track) ? ` · ${R.docNote(d, track)}` : ""}</div>
                    <ResidencyNote value={it.note} disabled={busy} onSave={(v) => post({ action: "update", id: d.id, note: v })} />
                  </div>
                  {d.fresh && (
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <input type="date" value={it.date || ""} disabled={busy} title={t("取得日")}
                        onChange={(e) => post({ action: "update", id: d.id, date: e.target.value })}
                        style={{ fontFamily: "inherit", fontSize: 11, padding: "2px 4px", borderRadius: 5, border: `1px solid ${stale ? "#ef4444" : "#334155"}`, background: "#0b1220", color: "#cbd5e1", colorScheme: "dark" }} />
                      {stale && <div style={{ fontSize: 11, color: "#f87171", marginTop: 2 }}>{t("已超過 3 個月，要重拿")}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
