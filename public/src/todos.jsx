// 期限：點一下跳出日曆選日期 (清空 = 沒有期限)；到期前 7 天、3 天、當天會推 Telegram 提醒
function DueChip({ x, d, disabled, onSet }) {
  const ref = useRef(null);
  const open = () => { if (disabled) return; try { ref.current.showPicker(); } catch { ref.current.focus(); } };
  return (
    <span style={{ position: "relative", whiteSpace: "nowrap" }}>
      <span onClick={open} title={t("點一下設定期限；到期前 7 天、3 天、當天會推 Telegram 提醒")}
        style={{ fontSize: 12, cursor: "pointer", color: d ? d.c : "#334155" }}>{d ? d.t : t("期限")}</span>
      <input ref={ref} type="date" value={x.due || ""} onChange={(e) => onSet(e.target.value)} tabIndex={-1}
        style={{ position: "absolute", right: 0, top: 0, width: 1, height: 1, opacity: 0, border: 0, padding: 0, colorScheme: "dark" }} />
    </span>
  );
}

// ── 📌 待辦 (資料 /api/todos，存 data/todos.json；Telegram /todo、/todos 同一份) ──
// 分類 (順序 = 面板顯示順序)；名稱用 tk 標記，render 時再 t()
const TODO_LISTS = [["invest", tk("📈 投資")], ["life", tk("🏠 生活")], ["work", tk("💻 工作")]];

function TodoCard() {
  const [data, setData] = useState(null);
  const [texts, setTexts] = useState({}); // 每欄自己的新增輸入框 { invest: "…", life: "…" }
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState(null); // { id, title, due, list } — 正在改的那一項
  const load = () => fetch("/api/todos").then((r) => r.json()).then((d) => d.status === "ok" && setData(d)).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const post = (body) => {
    setErr(null);
    setBusy(true);
    return fetch("/api/todos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then((d) => { if (d.status === "ok") { setData(d); return true; } setErr(d.error); return false; })
      .catch((e) => { setErr(e.message); return false; })
      .finally(() => setBusy(false));
  };
  if (!data) return null;

  const today = data.today;
  const md = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
  const tomorrow = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  const doing = (x) => x.progress === "doing";
  const open = data.items.filter((x) => x.status === "open").sort((a, b) =>
    (doing(a) !== doing(b) ? (doing(a) ? -1 : 1) : !a.due !== !b.due ? (a.due ? -1 : 1) : a.due !== b.due ? (a.due < b.due ? -1 : 1) : a.createdAt - b.createdAt));
  const recent = data.items.filter((x) => x.status === "done" && x.doneAt && Date.now() - x.doneAt < 86400000)
    .sort((a, b) => b.doneAt - a.doneAt);
  const urgent = open.filter((x) => x.due && x.due <= today).length;
  const dueLabel = (x) => {
    if (!x.due) return null;
    if (x.due < today) return { t: t("逾期 {d}", { d: md(x.due) }), c: "#f87171" };
    if (x.due === today) return { t: t("今天"), c: "#fbbf24" };
    if (x.due === tomorrow) return { t: t("明天"), c: "#94a3b8" };
    return { t: md(x.due), c: "#64748b" };
  };
  const sub = { fontSize: 11, color: "#64748b" };
  const btn = { fontSize: 11, padding: "1px 7px", borderRadius: 4, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontFamily: "inherit" };
  const submit = (list) => (e) => {
    e.preventDefault();
    const text = texts[list] || "";
    if (!text.trim() || busy) return;
    post({ action: "add", text, list }).then((ok) => ok && setTexts((m) => ({ ...m, [list]: "" })));
  };

  // 一列待辦 (或正在編輯的那列)
  const renderRow = (x) => {
        const d = dueLabel(x);
        if (editing?.id === x.id) {
          // 編輯：內容 / 日期 / 分類；Enter 存、Esc 取消
          const save = () => post({ action: "edit", id: x.id, title: editing.title, due: editing.due || null, list: editing.list })
            .then((ok) => ok && setEditing(null));
          const key = (e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(null); };
          const field = { fontFamily: "inherit", fontSize: 12, padding: "4px 6px", borderRadius: 6, border: "1px solid #334155", background: "#0b1220", color: "#e2e8f0" };
          return (
            <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 0", borderTop: "1px solid #1e293b", flexWrap: "wrap" }}>
              <input autoFocus value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} onKeyDown={key}
                style={{ ...field, flex: 1, minWidth: 140, fontSize: 13 }} />
              <input type="date" value={editing.due || ""} onChange={(e) => setEditing({ ...editing, due: e.target.value })} onKeyDown={key}
                style={{ ...field, colorScheme: "dark" }} title={t("截止日 (清空 = 沒有)")} />
              <select value={editing.list} onChange={(e) => setEditing({ ...editing, list: e.target.value })} style={field}>
                {TODO_LISTS.map(([v, name]) => <option key={v} value={v}>{t(name)}</option>)}
              </select>
              <button style={{ ...btn, color: "#e2e8f0", background: "#1d4ed8", border: "none" }} disabled={busy || !editing.title.trim()} onClick={save}>{t("儲存")}</button>
              <button style={btn} onClick={() => setEditing(null)}>{t("取消")}</button>
            </div>
          );
        }
        return (
          <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 0", borderTop: "1px solid #1e293b" }}>
            <input type="checkbox" checked={false} disabled={busy} onChange={() => post({ action: "done", id: x.id })} style={{ cursor: "pointer" }} title={t("完成")} />
            <span style={{ fontSize: 13, color: "#e2e8f0", flex: 1, cursor: x.source === "auto" ? "default" : "text" }}
              title={x.source === "auto" ? t("自動建立的待辦不能改，條件消失會自己打勾") : t("點一下修改")}
              onClick={() => x.source !== "auto" && !busy && setEditing({ id: x.id, title: x.title, due: x.due || "", list: x.list || "invest" })}>
              {doing(x) && <span style={{ fontSize: 11, fontWeight: 600, color: "#93c5fd", background: "#1e3a8a", borderRadius: 4, padding: "1px 6px", marginRight: 6 }}>{t("進行中")}</span>}
              {x.source === "auto" && <span title={t("系統自動建立")} style={{ marginRight: 4 }}>🤖</span>}
              {x.title}
            </span>
            {x.source === "auto"
              ? d && <span style={{ fontSize: 12, color: d.c, whiteSpace: "nowrap" }}>{d.t}</span>
              : <DueChip x={x} d={d} disabled={busy} onSet={(due) => post({ action: "edit", id: x.id, due: due || null })} />}
            <button style={{ ...btn, color: doing(x) ? "#93c5fd" : "#94a3b8" }} disabled={busy}
              onClick={() => post({ action: "progress", id: x.id, progress: doing(x) ? "todo" : "doing" })}
              title={doing(x) ? t("改回尚未進行") : t("開始進行")}>{doing(x) ? "⏸" : "▶"}</button>
          </div>
        );
  };

  return (
    <div style={{ background: "#111827", borderRadius: 12, border: `1px solid ${urgent ? "#f8717166" : "#1e293b"}`, padding: "12px 20px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "#e2e8f0", fontWeight: 600 }}>{t("📌 待辦")}</span>
        <span style={sub}>{t("{n} 項", { n: open.length })}{urgent ? "" : open.length ? " · " + t("今天沒有到期的") : ""}</span>
        {urgent > 0 && <span style={{ fontSize: 12, color: "#f87171" }}>{t("{n} 項今天到期或逾期", { n: urgent })}</span>}
        <span style={{ ...sub, marginLeft: "auto" }}>{t("Telegram：/todo [生活|工作] 明天 內容 · /todos　🤖 = 系統自動建立，條件消失會自己打勾")}</span>
      </div>
      {/* 三欄並排 (投資 / 生活 / 工作)，視窗窄時自動換行 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12, marginTop: 6 }}>
        {TODO_LISTS.map(([list, label]) => {
          const name = t(label);
          const rows = open.filter((x) => (x.list || "invest") === list);
          const late = rows.filter((x) => x.due && x.due <= today).length;
          const done = recent.filter((x) => (x.list || "invest") === list);
          return (
            <div key={list} style={{ background: "#0b1220", borderRadius: 10, border: `1px solid ${late ? "#f8717155" : "#1e293b"}`, padding: "10px 14px", display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 4 }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: "#e2e8f0" }}>{name}</span>
                <span style={sub}>{t("{n} 項", { n: rows.length })}</span>
                {late > 0 && <span style={{ fontSize: 11, color: "#f87171", marginLeft: "auto" }}>{t("{n} 項今天到期或逾期", { n: late })}</span>}
              </div>
              {rows.length === 0 && <div style={{ ...sub, padding: "8px 0" }}>{t("沒有待辦 🎉")}</div>}
              {rows.map(renderRow)}
              <form onSubmit={submit(list)} style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 8 }}>
                <input value={texts[list] || ""} onChange={(e) => setTexts((m) => ({ ...m, [list]: e.target.value }))}
                  placeholder={t("新增：開頭可寫日期，例如「週五 訂機票」")}
                  style={{ flex: 1, minWidth: 0, fontFamily: "inherit", fontSize: 12, padding: "5px 8px", borderRadius: 6, border: "1px solid #334155", background: "#111827", color: "#e2e8f0" }} />
                <button type="submit" disabled={busy || !(texts[list] || "").trim()} style={{ ...btn, color: "#e2e8f0", padding: "4px 10px" }}>{t("新增")}</button>
              </form>
              {/* 24 小時內完成的：預設收起 (按錯時改回用) */}
              {done.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  <button type="button" onClick={() => setShowDone(!showDone)} style={{ ...btn, border: "none", padding: 0 }}>
                    {showDone ? "▾ " : "▸ "}{t("今天完成 {n} 項", { n: done.length })}
                  </button>
                  {showDone && done.map((x) => (
                    <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0", opacity: 0.6 }}>
                      <input type="checkbox" checked disabled={busy} onChange={() => post({ action: "reopen", id: x.id })} style={{ cursor: "pointer" }} title={t("改回未完成")} />
                      <span style={{ fontSize: 12, color: "#94a3b8", flex: 1 }}>{x.title}</span>
                      <span style={sub}>{x.doneBy === "auto" ? t("條件已消失") : t("已完成")}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {err && <div style={{ fontSize: 12, color: "#fca5a5", marginTop: 6 }}>{err}</div>}
    </div>
  );
}

