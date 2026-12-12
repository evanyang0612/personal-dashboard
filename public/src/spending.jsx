// ── 💳 家庭支出 ──────────────────────────────────────────────────────────────
// 資料：/api/spending (lib/spending.js + lib/spending-store.js)。帳單由 scripts/spending-mail.js 每天從 Gmail 自動匯入。
const SPEND_SOURCES = { esun: tk("玉山"), taishin: tk("台新"), schwab: tk("嘉信"), other: tk("其他") }; // 明細表的「卡」欄
const MANUAL_METHODS = { cash: tk("💵 現金"), transfer: tk("🏦 轉帳") };
const srcLabel = (tx) => (tx.source === "manual" ? t(MANUAL_METHODS[tx.method] || tk("手動")) : t(SPEND_SOURCES[tx.source] || tk("其他")) + (tx.card ? ` ${tx.card}` : ""));
const todayISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const EMPTY_MANUAL = () => ({ id: null, date: todayISO(), desc: "", amount: "", currency: "JPY", category: "餐飲", method: "cash" });
const SPEND_COLORS = ["#3b82f6", "#f97316", "#22c55e", "#a855f7", "#eab308", "#ec4899", "#14b8a6", "#ef4444",
  "#8b5cf6", "#84cc16", "#06b6d4", "#f43f5e", "#64748b", "#d946ef", "#0ea5e9"];

// 年度分類圓餅圖 (甜甜圈)：rows = [{category, amount, color}]，已由大到小排
// hover = 目前指到的分類 (圓餅和右邊圖例共用)：該片放大、其他變淡、中間顯示類別/金額/占比
function SpendDonut({ rows, total, hover, onHover, selected, onSelect, size = 220 }) {
  const c0 = size / 2, R = c0 - 8, IR = R * 0.6;
  let a0 = -Math.PI / 2;
  const pt = (rad, a) => [c0 + rad * Math.cos(a), c0 + rad * Math.sin(a)];
  const h = rows.find((c) => c.category === (hover || selected));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flex: "none" }} onMouseLeave={() => onHover(null)}>
      {rows.map((c) => {
        const frac = c.amount / total;
        if (frac <= 0) return null;
        const on = c.category === hover || c.category === selected;
        const r = on ? R + 7 : R;
        const a1 = a0 + Math.min(frac, 0.99999) * 2 * Math.PI;
        const big = frac > 0.5 ? 1 : 0;
        const [x0, y0] = pt(r, a0), [x1, y1] = pt(r, a1), [x2, y2] = pt(IR, a1), [x3, y3] = pt(IR, a0);
        const d = `M${x0},${y0} A${r},${r} 0 ${big} 1 ${x1},${y1} L${x2},${y2} A${IR},${IR} 0 ${big} 0 ${x3},${y3} Z`;
        a0 = a1;
        return (
          <path key={c.category} d={d} fill={c.color} stroke="#111827" strokeWidth="1.5"
            opacity={(hover || selected) && !on ? 0.35 : 1} style={{ cursor: "pointer", transition: "opacity .15s" }}
            onMouseEnter={() => onHover(c.category)} onClick={() => onSelect(c.category)} />
        );
      })}
      {h ? (
        <>
          <text x={c0} y={c0 - 12} textAnchor="middle" fill={h.color} fontSize="14" fontWeight="700">{t(h.category)}</text>
          <text x={c0} y={c0 + 8} textAnchor="middle" fill="#e2e8f0" fontSize="15" fontWeight="700" className="mono">{ntd(h.amount)}</text>
          <text x={c0} y={c0 + 26} textAnchor="middle" fill="#94a3b8" fontSize="12" className="mono">{((h.amount / total) * 100).toFixed(1)}%</text>
        </>
      ) : (
        <>
          <text x={c0} y={c0 - 4} textAnchor="middle" fill="#64748b" fontSize="11">{t("全年")}</text>
          <text x={c0} y={c0 + 14} textAnchor="middle" fill="#e2e8f0" fontSize="15" fontWeight="700" className="mono">{ntd(total)}</text>
        </>
      )}
    </svg>
  );
}

const ntd = (n) => (n < 0 ? "-" : "") + "NT$" + Math.round(Math.abs(n)).toLocaleString();

function SpendingView() {
  const [data, setData] = useState(null);
  const [month, setMonth] = useState(null);
  const [year, setYear] = useState(null);
  const [view, setView] = useState("month"); // 分頁：單月 / 全年
  const [hoverCat, setHoverCat] = useState(null);
  const [yearCat, setYearCat] = useState(null); // 全年圓餅點選的類別 → 列出那一年該類的消費
  const [yearSort, setYearSort] = useState("amount");
  const [scope, setScope] = useState("merchant"); // merchant = 整家店都改；one = 只改這筆
  const [filter, setFilter] = useState(null);
  const [tripForm, setTripForm] = useState({ name: "", from: "", to: "" });
  const [manual, setManual] = useState(EMPTY_MANUAL);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const accept = (d) => {
    if (d.status !== "ok") throw new Error(d.error || t("失敗"));
    setData(d);
    setMonth((m) => (m && d.months.includes(m) ? m : d.months[0] || null));
    return d;
  };
  useEffect(() => {
    fetch("/api/spending").then((r) => r.json()).then(accept).catch((e) => setMsg({ err: true, text: String(e.message || e) }));
  }, []);
  const post = (body) => {
    setBusy(true);
    return fetch("/api/spending", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then(accept)
      .catch((e) => { setMsg({ err: true, text: String(e.message || e) }); return null; })
      .finally(() => setBusy(false));
  };

  const box = { background: "#111827", border: "1px solid #1e293b", borderRadius: 12, padding: 16 };
  const sub = { fontSize: 11, color: "#64748b" };
  const ctl = { fontFamily: "inherit", fontSize: 12, padding: "4px 8px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0" };

  const note = msg && <div style={{ fontSize: 12, marginBottom: 12, color: msg.err ? "#fca5a5" : "#94a3b8" }}>{msg.text}</div>;

  if (!data) return <div style={{ marginBottom: 20 }}>{note || <div style={sub}>{t("載入中…")}</div>}</div>;
  if (!data.months.length) {
    return (
      <div style={{ marginBottom: 20 }}>
        {note}
        <div style={{ ...box, fontSize: 13, color: "#94a3b8", lineHeight: 1.8 }}>
          {t("還沒有資料。每天早上 08:30 會自動從 Gmail 抓玉山 / 台新的電子帳單；新商店會自動分類，分錯的在明細表直接改。")}
        </div>
      </div>
    );
  }

  const cur = data.summaries[month] || { total: 0, count: 0, byCategory: [] };
  const prevMonth = data.months[data.months.indexOf(month) + 1];
  const prev = prevMonth ? data.summaries[prevMonth] : null;
  const prevBy = Object.fromEntries((prev?.byCategory || []).map((c) => [c.category, c.amount]));
  const maxCat = Math.max(1, ...cur.byCategory.map((c) => c.amount));
  const rows = data.list.filter((tx) => tx.month === month && tx.kind === "spend" &&
    (!filter || (tx.category || "未分類") === filter));
  const unclassified = cur.byCategory.find((c) => c.category === "未分類")?.count || 0;
  const diff = prev ? cur.total - prev.total : null;

  // 年度：把該年每個月的分類加總
  const years = [...new Set(data.months.map((m) => m.slice(0, 4)))];
  const yr = year && years.includes(year) ? year : (month || years[0]).slice(0, 4);
  const yMonths = data.months.filter((m) => m.startsWith(yr));
  const yBy = {};
  for (const m of yMonths) for (const c of data.summaries[m].byCategory) yBy[c.category] = (yBy[c.category] || 0) + c.amount;
  const yRows = Object.entries(yBy).filter(([, a]) => a > 0).sort((a, b) => b[1] - a[1])
    .map(([category, amount], i) => ({ category, amount, color: category === "未分類" ? "#b45309" : SPEND_COLORS[i % SPEND_COLORS.length] }));
  const yTotal = yRows.reduce((a, c) => a + c.amount, 0);
  const pickCat = (c) => setYearCat((x) => (x === c ? null : c));
  const yCatRows = yearCat
    ? data.list.filter((tx) => tx.kind === "spend" && !tx.excluded && tx.month.startsWith(yr) && (tx.category || "未分類") === yearCat)
      .sort(yearSort === "amount" ? (a, b) => b.amount - a.amount : (a, b) => (a.date < b.date ? 1 : -1))
    : [];
  const yCatColor = yRows.find((c) => c.category === yearCat)?.color;
  // 換年份時，單月跳到那一年最新的月份 (單月選單只列該年)
  const pickYear = (y) => {
    setYear(y);
    setYearCat(null);
    const m = data.months.find((x) => x.startsWith(y));
    if (m) { setMonth(m); setFilter(null); }
  };
  const secTitle = { display: "flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, color: "#e2e8f0", marginBottom: 8 };

  const setCategory = (tx, category) => {
    // 手續費沒有自己的店家規則 (跟著原消費)，改它一律只改這一筆
    // 旅遊是依幣別 / 旅行期間判斷的，改店家規則會被蓋掉 → 旅遊中的交易也只改這一筆
    // 手動記帳的分類本來就是這一筆自己的
    if (scope === "one" || tx.feeOf || tx.trip || tx.source === "manual") return post({ action: "override", id: tx.id, category: category || null });
    if (!category) return;
    if (tx.override) post({ action: "override", id: tx.id, category: null });
    return post({ action: "rule", merchant: tx.ruleKey || tx.desc, category });
  };

  const saveManual = () => {
    const m = manual;
    post({ action: "saveManual", ...m, amount: Number(m.amount) }).then((d) => {
      if (!d) return;
      setManual({ ...EMPTY_MANUAL(), date: m.date, currency: m.currency, method: m.method });
      // 跳到剛記的那個月，馬上看得到
      const mon = m.date.slice(0, 7);
      setYear(mon.slice(0, 4)); setMonth(mon); setFilter(null); setView("month");
      setMsg({ text: (m.id ? t("已修改：{s}", { s: `${m.date} ${m.desc}` }) : t("已記下：{s}", { s: `${m.date} ${m.desc}` })) });
    });
  };
  const editManual = (tx) => setManual({
    id: tx.id, date: tx.date, desc: tx.desc, amount: String(tx.origAmount ?? tx.amount),
    currency: tx.origCurrency || "TWD", category: tx.category, method: tx.method,
  });

  return (
    <div style={{ marginBottom: 20 }}>
      {note}
      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        {[["month", t("🗓 單月")], ["year", t("📅 全年")]].map(([k, v]) => (
          <button key={k} onClick={() => setView(k)}
            style={{ fontFamily: "inherit", fontSize: 13, fontWeight: 600, padding: "6px 16px", borderRadius: 8, cursor: "pointer",
              border: "1px solid " + (view === k ? "#3b82f6" : "#334155"), background: view === k ? "#1e3a8a" : "transparent", color: view === k ? "#fff" : "#94a3b8" }}>{v}</button>
        ))}
      </div>
      {view === "year" && (
      <div style={{ ...box, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <select value={yr} onChange={(e) => pickYear(e.target.value)} style={ctl}>
            {years.map((y) => <option key={y} value={y}>{t("{y} 年", { y })}</option>)}
          </select>
          <span className="mono" style={{ fontSize: 15, fontWeight: 700 }}>{ntd(yTotal)}</span>
          <span style={sub}>{t("{n} 個月有資料", { n: yMonths.length })}{yMonths.length ? t("（{a}–{b} 月）", { a: +yMonths[yMonths.length - 1].slice(5), b: +yMonths[0].slice(5) }) : ""} · {t("月平均")} {ntd(yMonths.length ? yTotal / yMonths.length : 0)}</span>
        </div>
        {yTotal > 0 ? (
          <div style={{ display: "flex", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
            <SpendDonut rows={yRows} total={yTotal} hover={hoverCat} onHover={setHoverCat} selected={yearCat} onSelect={pickCat} />
            <div style={{ flex: "1 1 260px", maxWidth: 420, display: "grid", gridTemplateColumns: "12px 1fr auto auto", gap: "4px 10px", alignItems: "center", fontSize: 13 }}>
              {yRows.map((c) => {
                const on = hoverCat === c.category || yearCat === c.category;
                const cell = { padding: "2px 0", opacity: (hoverCat || yearCat) && !on ? 0.45 : 1, fontWeight: on ? 700 : 400, cursor: "pointer" };
                const hv = { onMouseEnter: () => setHoverCat(c.category), onMouseLeave: () => setHoverCat(null), onClick: () => pickCat(c.category) };
                return (
                  <React.Fragment key={c.category}>
                    <span {...hv} style={{ ...cell, width: 10, height: 10, borderRadius: 2, background: c.color, padding: 0 }} />
                    <span {...hv} style={{ ...cell, color: on ? c.color : undefined }}>{t(c.category)}</span>
                    <span {...hv} className="mono" style={{ ...cell, textAlign: "right" }}>{ntd(c.amount)}</span>
                    <span {...hv} className="mono" style={{ ...cell, ...sub, textAlign: "right", minWidth: 36 }}>{((c.amount / yTotal) * 100).toFixed(1)}%</span>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        ) : <div style={sub}>{t("這一年沒有支出")}</div>}
        {yTotal > 0 && !yearCat && <div style={{ ...sub, marginTop: 8 }}>{t("點圓餅或類別名稱，看那一類實際買了什麼")}</div>}
        {yearCat && (
          <div style={{ marginTop: 14, borderTop: "1px solid #1e293b", paddingTop: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 700, color: yCatColor }}>{t("{y} 年", { y: yr })} · {t(yearCat)}</span>
              <span style={sub}>{t("{n} 筆", { n: yCatRows.length })} · {ntd(yCatRows.reduce((a, tx) => a + tx.amount, 0))}</span>
              <span style={{ flex: 1 }} />
              {[["amount", t("依金額")], ["date", t("依日期")]].map(([k, v]) => (
                <button key={k} onClick={() => setYearSort(k)}
                  style={{ ...ctl, fontSize: 11, background: yearSort === k ? "#1d4ed8" : ctl.background, border: yearSort === k ? "none" : ctl.border }}>{v}</button>
              ))}
              <button onClick={() => setYearCat(null)} style={{ ...ctl, fontSize: 11 }}>{t("✕ 收起")}</button>
            </div>
            <div style={{ maxHeight: 380, overflowY: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <tbody>
                  {yCatRows.map((tx) => (
                    <tr key={tx.id} style={{ borderTop: "1px solid #1e293b" }}>
                      <td className="mono" style={{ padding: "5px 6px", ...sub, whiteSpace: "nowrap" }}>{tx.date}</td>
                      <td style={{ padding: "5px 6px" }}>
                        {tx.desc}{tx.trip && <span style={{ ...sub, marginLeft: 6 }}>🧳 {tx.trip}</span>}
                      </td>
                      <td style={{ padding: "5px 6px", ...sub, whiteSpace: "nowrap" }}>{srcLabel(tx)}</td>
                      <td className="mono" style={{ padding: "5px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                        {ntd(tx.amount)}
                        {tx.origCurrency && <div style={sub}>{tx.origCurrency} {tx.origAmount.toLocaleString()}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      )}

      {view === "month" && (<>
      <div style={secTitle}>
        <select value={yr} onChange={(e) => pickYear(e.target.value)} style={{ ...ctl, fontWeight: 400 }}>
          {years.map((y) => <option key={y} value={y}>{t("{y} 年", { y })}</option>)}
        </select>
        <select value={month || ""} onChange={(e) => { setMonth(e.target.value); setFilter(null); }} style={{ ...ctl, fontWeight: 400 }}>
          {data.months.filter((m) => m.startsWith(yr)).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        {busy && <span style={{ ...sub, fontWeight: 400 }}>{t("處理中…")}</span>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 12 }}>
        <div style={box}>
          <div style={sub}>{t("本月刷卡支出")}</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700 }}>{ntd(cur.total)}</div>
          <div style={sub}>{t("{n} 筆", { n: cur.count })}{cur.rebates ? " · " + t("另有回饋 {x}", { x: ntd(cur.rebates) }) : ""}</div>
        </div>
        <div style={box}>
          <div style={sub}>{t("比上月")}{prevMonth ? `（${prevMonth}）` : ""}</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700, color: diff == null ? "#64748b" : diff > 0 ? "#f87171" : "#4ade80" }}>
            {diff == null ? "—" : (diff > 0 ? "+" : "") + ntd(diff)}
          </div>
          <div style={sub}>{prev && prev.total ? `${diff > 0 ? "+" : ""}${((diff / prev.total) * 100).toFixed(0)}%` : t("沒有上月資料")}</div>
        </div>
        <div style={box}>
          <div style={sub}>{t("未分類")}</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700, color: unclassified ? "#fbbf24" : "#4ade80" }}>{t("{n} 筆", { n: unclassified })}</div>
          {unclassified > 0 && data.llm && (
            <button disabled={busy} onClick={() => post({ action: "classify" }).then((d) => d && setMsg({ text: d.llmError ? t("自動分類失敗：{e}", { e: d.llmError }) : t("自動分類 {n} 家店", { n: d.classified }) }))}
              style={{ ...ctl, marginTop: 4, fontSize: 11 }}>{t("🤖 再自動分類一次")}</button>
          )}
          {!data.llm && <div style={sub}>{t("沒有 ANTHROPIC_API_KEY，請手動分類")}</div>}
        </div>
      </div>

      <div style={{ ...box, marginBottom: 12 }}>
        <div style={{ ...sub, marginBottom: 8 }}>{filter ? t("分類（點一下篩選明細，再點一次取消）") : t("分類（點一下篩選明細）")}</div>
        {cur.byCategory.map((c) => {
          const p = prevBy[c.category];
          const on = filter === c.category;
          return (
            <div key={c.category} onClick={() => setFilter(on ? null : c.category)}
              style={{ display: "grid", gridTemplateColumns: "84px 1fr 110px 120px", gap: 10, alignItems: "center", padding: "4px 6px", borderRadius: 6, cursor: "pointer", background: on ? "#1e293b" : "transparent" }}>
              <span style={{ fontSize: 13, color: c.category === "未分類" ? "#fbbf24" : "#e2e8f0" }}>{t(c.category)}</span>
              <div style={{ height: 10, background: "#1e293b", borderRadius: 5 }}>
                <div style={{ width: `${Math.max(0, (c.amount / maxCat) * 100)}%`, height: "100%", background: c.category === "未分類" ? "#b45309" : "#3b82f6", borderRadius: 5 }} />
              </div>
              <span className="mono" style={{ fontSize: 13, textAlign: "right" }}>
                {ntd(c.amount)} <span style={sub}>{cur.total ? ((c.amount / cur.total) * 100).toFixed(0) : 0}%</span>
              </span>
              <span className="mono" style={{ ...sub, textAlign: "right" }}>
                {p == null ? t("上月 —") : t("上月 {x}", { x: ntd(p) })}
              </span>
            </div>
          );
        })}
      </div>

      <div style={{ ...box, marginBottom: 12 }}>
        <div style={{ ...sub, marginBottom: 6 }}>
          {t("🧳 旅行期間：出國刷外幣會自動算「旅遊」；國內旅行在這裡標日期，期間內的消費也算旅遊（固定帳單、訂閱除外）")}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {data.trips.map((tr) => (
            <span key={tr.id} style={{ ...ctl, display: "inline-flex", gap: 6, alignItems: "center" }}>
              {tr.name} <span className="mono" style={sub}>{tr.from.slice(5)}–{tr.to.slice(5)}</span>
              <span onClick={() => !busy && window.confirm(t("刪掉「{s}」？", { s: tr.name })) && post({ action: "removeTrip", id: tr.id })}
                style={{ cursor: "pointer", color: "#94a3b8" }}>✕</span>
            </span>
          ))}
          <input placeholder={t("例：北海道")} value={tripForm.name} onChange={(e) => setTripForm({ ...tripForm, name: e.target.value })} style={{ ...ctl, width: 110 }} />
          <input type="date" value={tripForm.from} onChange={(e) => setTripForm({ ...tripForm, from: e.target.value, to: tripForm.to || e.target.value })} style={ctl} />
          <span style={sub}>{t("到")}</span>
          <input type="date" value={tripForm.to} onChange={(e) => setTripForm({ ...tripForm, to: e.target.value })} style={ctl} />
          <button disabled={busy || !tripForm.name || !tripForm.from || !tripForm.to}
            onClick={() => post({ action: "addTrip", ...tripForm }).then((d) => d && setTripForm({ name: "", from: "", to: "" }))}
            style={{ ...ctl, cursor: "pointer" }}>{t("＋ 加旅行")}</button>
        </div>
      </div>

      <div style={{ ...box, marginBottom: 12, borderColor: manual.id ? "#b45309" : "#1e293b" }}>
        <div style={{ ...sub, marginBottom: 6 }}>
          ✍️ {manual.id ? t("修改手動記帳") : t("手動記一筆")}{t("：現金、銀行轉帳這些信用卡帳單看不到的支出（日圓 / 美元會用當天匯率換臺幣）")}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <input type="date" value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} style={ctl} />
          <input placeholder={t("說明，例：超市、房租")} value={manual.desc} onChange={(e) => setManual({ ...manual, desc: e.target.value })}
            style={{ ...ctl, width: 180 }} />
          <input type="number" placeholder={t("金額")} value={manual.amount} onChange={(e) => setManual({ ...manual, amount: e.target.value })}
            style={{ ...ctl, width: 110 }} className="mono" />
          <select value={manual.currency} onChange={(e) => setManual({ ...manual, currency: e.target.value })} style={ctl}>
            {["JPY", "TWD", "USD"].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={manual.category} onChange={(e) => setManual({ ...manual, category: e.target.value })} style={ctl}>
            {data.categories.map((c) => <option key={c} value={c}>{t(c)}</option>)}
          </select>
          <select value={manual.method} onChange={(e) => setManual({ ...manual, method: e.target.value })} style={ctl}>
            {Object.entries(MANUAL_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button disabled={busy || !manual.date || !manual.desc.trim() || !Number(manual.amount)} onClick={saveManual}
            style={{ ...ctl, cursor: "pointer", background: "#1d4ed8", border: "none" }}>{manual.id ? t("儲存修改") : t("＋ 記下")}</button>
          {manual.id && <button onClick={() => setManual(EMPTY_MANUAL())} style={{ ...ctl, cursor: "pointer" }}>{t("取消")}</button>}
        </div>
      </div>

      <div style={box}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
          <span style={sub}>{t("明細")}{filter ? `：${t(filter)}` : ""}（{t("{n} 筆", { n: rows.length })}）· {t("改分類時")}</span>
          {[["merchant", t("整家店都改")], ["one", t("只改這一筆")]].map(([k, v]) => (
            <button key={k} onClick={() => setScope(k)} style={{ ...ctl, fontSize: 11, padding: "2px 8px", background: scope === k ? "#3b82f6" : "#1e293b" }}>{v}</button>
          ))}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ color: "#64748b", fontSize: 11, textAlign: "left" }}>
                <th style={{ padding: 6 }}>{t("日期")}</th><th style={{ padding: 6 }}>{t("說明")}</th><th style={{ padding: 6 }}>{t("卡")}</th>
                <th style={{ padding: 6, textAlign: "right" }}>{t("金額")}</th><th style={{ padding: 6 }}>{t("分類")}</th>
                <th style={{ padding: 6 }} title={t("不算進支出 (代墊、轉帳等)")}>{t("不計")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((tx) => (
                <tr key={tx.id} style={{ borderTop: "1px solid #1e293b", opacity: tx.excluded ? 0.4 : 1 }}>
                  <td className="mono" style={{ padding: 6, whiteSpace: "nowrap" }}>{tx.date.slice(5)}</td>
                  <td style={{ padding: 6, textDecoration: tx.excluded ? "line-through" : "none" }}>
                    <span style={{ color: tx.feeOf ? "#64748b" : "inherit" }}>{tx.desc}</span>{tx.installment && <span style={{ ...sub, marginLeft: 6 }}>{t("分期")}</span>}
                    {tx.trip && !tx.feeOf && <span style={{ ...sub, marginLeft: 6 }}>🧳 {tx.trip}</span>}
                  </td>
                  <td style={{ padding: 6, ...sub, whiteSpace: "nowrap" }}>
                    {srcLabel(tx)}
                    {tx.source === "manual" && (
                      <>
                        <span title={t("修改")} onClick={() => !busy && editManual(tx)} style={{ cursor: "pointer", marginLeft: 8, color: "#94a3b8" }}>✎</span>
                        <span title={t("刪除")} onClick={() => !busy && window.confirm(t("刪掉「{s}」？", { s: `${tx.date} ${tx.desc}` })) && post({ action: "removeManual", id: tx.id })}
                          style={{ cursor: "pointer", marginLeft: 6, color: "#94a3b8" }}>✕</span>
                      </>
                    )}
                  </td>
                  <td className="mono" style={{ padding: 6, textAlign: "right", color: tx.amount < 0 ? "#4ade80" : "#e2e8f0", whiteSpace: "nowrap" }}>
                    {ntd(tx.amount)}
                    {tx.origCurrency && <div style={sub}>{tx.origCurrency} {tx.origAmount.toLocaleString()}</div>}
                  </td>
                  <td style={{ padding: 6 }}>
                    <select value={tx.category || ""} disabled={busy} onChange={(e) => setCategory(tx, e.target.value)}
                      style={{ ...ctl, padding: "2px 4px", borderColor: tx.category ? "#334155" : "#b45309", color: tx.override && tx.source !== "manual" ? "#fbbf24" : "#e2e8f0" }}>
                      {tx.source !== "manual" && <option value="">{scope === "one" && tx.override ? t("↩ 回到店家規則") : t("— 未分類 —")}</option>}
                      {data.categories.map((c) => <option key={c} value={c}>{t(c)}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: 6, textAlign: "center" }}>
                    <input type="checkbox" checked={!!tx.excluded} disabled={busy}
                      onChange={(e) => post({ action: "exclude", id: tx.id, excluded: e.target.checked })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ ...sub, marginTop: 8 }}>{t("黃字分類 = 這一筆手動指定過，不跟店家規則。💵 / 🏦 是手動記的現金 / 轉帳，可以 ✎ 修改或 ✕ 刪除。國外交易服務費跟著前一筆消費的分類。繳款、現金回饋不計入支出。外幣以入帳日匯率換算臺幣。")}</div>
      </div>
      </>)}
    </div>
  );
}

