// ── 📅 行程 (資料 /api/calendar：Google 日曆 iCal 私密網址，個人 + 公司，唯讀) ──
// 三種檢視：週 (時間軸，像 Google 日曆) / 月 (月曆格) / 清單 (接下來 14 天)。排版邏輯在 public/calgrid.js
const CAL_COLOR = { 個人: "#60a5fa", 公司: "#c084fc" };
const CAL_VIEWS = [["week", tk("週")], ["month", tk("月")], ["list", tk("清單")]];
const HOUR_PX = 44; // 週檢視一小時多高
const localDayStart = (iso) => Date.parse(`${iso}T00:00:00`); // 瀏覽器在同一台 Mac，本機時區 = 日曆時區
const calColor = (e) => CAL_COLOR[e.cal] || "#94a3b8";
const calTip = (e) => [e.title, e.allDay ? t("全天") : `${e.time}–${e.endTime || ""}`, e.location, e.cal && t(e.cal)].filter(Boolean).join("\n");

function CalendarCard({ days: listSpan = 14 }) {
  const G = window.CalGrid;
  const [view, setView] = useState(() => { try { return localStorage.getItem("cal-view") || "week"; } catch { return "week"; } });
  const [anchor, setAnchor] = useState(null); // 週/月檢視看的是哪一天所在的週/月；null = 今天
  const [data, setData] = useState(null);
  const [now, setNow] = useState(Date.now());

  const today = data?.today || todayIso();
  const at = anchor || today;
  const range = view === "week" ? { from: G.weekStart(at), days: 7 }
    : view === "month" ? { from: G.monthGrid(at)[0], days: 42 }
    : { from: today, days: listSpan };

  useEffect(() => {
    let live = true;
    const load = () => fetch(`/api/calendar?days=${range.days}&from=${range.from}`).then((r) => r.json())
      .then((d) => live && d.status === "ok" && setData(d)).catch(() => {});
    load();
    const id = setInterval(load, 15 * 60 * 1000);
    return () => { live = false; clearInterval(id); };
  }, [range.from, range.days]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60 * 1000); return () => clearInterval(id); }, []);

  const pickView = (v) => { setView(v); try { localStorage.setItem("cal-view", v); } catch {} };
  const step = (k) => setAnchor(view === "week" ? G.addDays(at, 7 * k) : G.addDays(at.slice(0, 8) + "01", k > 0 ? 32 : -1).slice(0, 8) + "01");
  const openWeek = (iso) => { setAnchor(iso); pickView("week"); };

  const sub = { fontSize: 11, color: "#64748b" };
  const btn = (on) => ({ fontFamily: "inherit", fontSize: 12, padding: "3px 10px", borderRadius: 6, cursor: "pointer",
    border: `1px solid ${on ? "#3b82f6" : "#334155"}`, background: on ? "#1e3a8a" : "transparent", color: "#e2e8f0" });
  const fresh = data && data.from === range.from; // 切換週/月時，新資料回來前先不畫舊的
  const events = fresh ? data.events : [];
  const configured = data ? data.calendars.filter((c) => c.configured) : [];

  // 標題：2026年11月 / 11/29 – 12/5
  const md = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
  const title = view === "month" ? (LANG === "zh" ? `${at.slice(0, 4)}年${monthName(at)}` : `${monthName(at)} ${at.slice(0, 4)}`)
    : view === "week" ? `${range.from.slice(0, 4)}  ${md(range.from)} – ${md(G.addDays(range.from, 6))}` : t("接下來 {d} 天", { d: listSpan });

  return (
    <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: "12px 20px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "#e2e8f0", fontWeight: 600, marginRight: 4 }}>{t("📅 行程")}</span>
        {view !== "list" && (<>
          <button style={btn(false)} onClick={() => setAnchor(null)}>{t("今天")}</button>
          <button style={btn(false)} onClick={() => step(-1)}>‹</button>
          <button style={btn(false)} onClick={() => step(1)}>›</button>
        </>)}
        <span style={{ fontSize: 15, color: "#e2e8f0", fontWeight: 600, marginLeft: 4 }}>{title}</span>
        {configured.map((c) => (
          <span key={c.name} style={{ fontSize: 11, color: c.ok ? CAL_COLOR[c.name] || "#94a3b8" : "#f87171" }}>● {t(c.name)}{c.ok ? "" : " " + t("抓取失敗")}</span>
        ))}
        <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
          {CAL_VIEWS.map(([k, name]) => <button key={k} style={btn(view === k)} onClick={() => pickView(k)}>{t(name)}</button>)}
        </span>
      </div>

      {data && !configured.length && (
        <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.7, marginTop: 8 }}>
          {t("還沒設定。Google 日曆 → 設定 → 你的日曆 → 整合日曆 → 「iCal 格式的私密網址」，存進鑰匙圈：")}<br />
          <code>security add-generic-password -U -s stock-dashboard -a GCAL_ICS_PERSONAL -T /usr/bin/security -w</code>{t("（公司的用 GCAL_ICS_WORK）")}
        </div>
      )}
      {configured.filter((c) => !c.ok).map((c) => <div key={c.name} style={{ fontSize: 12, color: "#fca5a5" }}>{c.name}：{c.error}</div>)}
      {!fresh && <div style={{ ...sub, padding: "16px 0" }}>{t("載入中…")}</div>}

      {fresh && view === "week" && <CalWeek days={G.weekDays(at)} events={events} today={today} now={now} sub={sub} />}
      {fresh && view === "month" && <CalMonth at={at} events={events} today={today} onDay={openWeek} />}
      {fresh && view === "list" && <CalList events={events} today={today} span={listSpan} sub={sub} />}
    </div>
  );
}

// ── 週檢視：上面一排全天行程，下面時間軸；重疊的行程並排 ──
function CalWeek({ days, events, today, now, sub }) {
  const G = window.CalGrid;
  const timed = events.filter((e) => !e.allDay);
  const [lo, hi] = days.reduce((r, d) => G.hourRange(timed.filter((e) => e.day === d), localDayStart(d), r), [8, 20]);
  const hours = Array.from({ length: hi - lo }, (_, i) => lo + i);
  const px = (min) => ((min - lo * 60) / 60) * HOUR_PX;
  const allDayRows = days.map((d) => events.filter((e) => e.allDay && G.eventOnDay(e, d)));
  const cols = "44px repeat(7, minmax(0, 1fr))";

  return (
    <div style={{ marginTop: 10 }}>
      {/* 星期 + 日期 */}
      <div style={{ display: "grid", gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => (
          <div key={d} style={{ textAlign: "center", paddingBottom: 6 }}>
            <div style={{ fontSize: 11, color: d === today ? "#60a5fa" : "#64748b" }}>{wdName(d)}</div>
            <div style={{ display: "inline-block", minWidth: 30, lineHeight: "30px", borderRadius: 15, fontSize: 18,
              background: d === today ? "#2563eb" : "transparent", color: d === today ? "#fff" : "#e2e8f0" }}>{+d.slice(8, 10)}</div>
          </div>
        ))}
      </div>
      {/* 全天 */}
      {allDayRows.some((r) => r.length) && (
        <div style={{ display: "grid", gridTemplateColumns: cols, borderTop: "1px solid #1e293b", padding: "3px 0" }}>
          <div style={{ ...sub, fontSize: 10, paddingTop: 3 }}>{t("全天")}</div>
          {allDayRows.map((r, i) => (
            <div key={i} style={{ padding: "0 2px" }}>
              {r.map((e, j) => (
                <div key={j} title={calTip(e)} style={{ fontSize: 11, background: calColor(e), color: "#0b1220", borderRadius: 4, padding: "1px 5px", marginBottom: 2,
                  whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.title}</div>
              ))}
            </div>
          ))}
        </div>
      )}
      {/* 時間軸 */}
      <div style={{ display: "grid", gridTemplateColumns: cols, borderTop: "1px solid #1e293b", position: "relative" }}>
        <div style={{ position: "relative", height: hours.length * HOUR_PX }}>
          {hours.map((h) => <div key={h} style={{ position: "absolute", top: px(h * 60) - 6, right: 6, fontSize: 10, color: "#64748b" }}>{h > lo ? `${h}:00` : ""}</div>)}
        </div>
        {days.map((d) => {
          const base = localDayStart(d);
          const nowMin = (now - base) / 60000;
          return (
            <div key={d} style={{ position: "relative", height: hours.length * HOUR_PX, borderLeft: "1px solid #1e293b",
              background: d === today ? "rgba(37,99,235,0.05)" : "transparent" }}>
              {hours.map((h) => <div key={h} style={{ position: "absolute", top: px(h * 60), left: 0, right: 0, borderTop: "1px solid #1e293b" }} />)}
              {G.layoutDay(timed.filter((e) => e.day === d), base).map(({ e, top, height, col, cols: n }, i) => (
                <div key={i} title={calTip(e)} style={{ position: "absolute", top: px(top) + 1, height: Math.max(height / 60 * HOUR_PX - 2, 14),
                  left: `calc(${(col / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)`, overflow: "hidden",
                  background: calColor(e) + "33", borderLeft: `3px solid ${calColor(e)}`, borderRadius: 4, padding: "1px 4px", fontSize: 11, lineHeight: 1.3, color: "#e2e8f0" }}>
                  <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.title}</div>
                  {height >= 40 && <div style={{ color: "#94a3b8" }}>{e.time}–{e.endTime}</div>}
                  {height >= 70 && e.location && <div style={{ color: "#94a3b8", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.location}</div>}
                </div>
              ))}
              {d === today && nowMin >= lo * 60 && nowMin <= hi * 60 && (
                <div style={{ position: "absolute", top: px(nowMin), left: 0, right: 0, borderTop: "2px solid #ef4444", zIndex: 2 }}>
                  <div style={{ position: "absolute", left: -5, top: -6, width: 10, height: 10, borderRadius: 5, background: "#ef4444" }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 月檢視：6 週月曆格，每格最多 3 個，其他「+N 個」；點日期跳到那一週 ──
function CalMonth({ at, events, today, onDay }) {
  const G = window.CalGrid;
  const grid = G.monthGrid(at);
  const month = at.slice(0, 7);
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))" }}>
        {grid.slice(0, 7).map((d) => <div key={d} style={{ textAlign: "center", fontSize: 11, color: "#64748b", paddingBottom: 4 }}>{wdName(d)}</div>)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", borderTop: "1px solid #1e293b", borderLeft: "1px solid #1e293b" }}>
        {grid.map((d) => {
          const list = events.filter((e) => G.eventOnDay(e, d)).sort((a, b) => (b.allDay - a.allDay) || a.start - b.start);
          const out = d.slice(0, 7) !== month;
          return (
            <div key={d} onClick={() => onDay(d)} style={{ minHeight: 92, borderRight: "1px solid #1e293b", borderBottom: "1px solid #1e293b",
              padding: "3px 4px", cursor: "pointer", opacity: out ? 0.45 : 1, overflow: "hidden" }}>
              <div style={{ textAlign: "center", marginBottom: 2 }}>
                <span style={{ display: "inline-block", minWidth: 22, lineHeight: "22px", borderRadius: 11, fontSize: 12,
                  background: d === today ? "#2563eb" : "transparent", color: d === today ? "#fff" : "#cbd5e1" }}>
                  {d.slice(8, 10) === "01" ? `${+d.slice(5, 7)}/1` : +d.slice(8, 10)}
                </span>
              </div>
              {list.slice(0, 3).map((e, i) => (
                <div key={i} title={calTip(e)} style={{ fontSize: 11, lineHeight: 1.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", borderRadius: 3, marginBottom: 1,
                  ...(e.allDay ? { background: calColor(e), color: "#0b1220", padding: "0 4px" } : { color: "#e2e8f0" }) }}>
                  {!e.allDay && <><span style={{ color: calColor(e) }}>●</span> <span style={{ color: "#94a3b8" }}>{e.time}</span> </>}{e.title}
                </div>
              ))}
              {list.length > 3 && <div style={{ fontSize: 11, color: "#94a3b8" }}>{t("+{n} 個", { n: list.length - 3 })}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 清單：接下來 N 天，按天列 (原本的樣子) ──
function CalList({ events, today, span, sub }) {
  const addDay = (iso, k) => window.CalGrid.addDays(iso, k);
  const label = (iso) => (iso === today || iso === addDay(today, 1) ? `${dayName(iso, today)}（${wdName(iso)}）` : dayName(iso, today));
  const days = [...new Set(events.map((e) => e.day))].filter((d) => d >= today).sort();
  if (!days.length) return <div style={{ fontSize: 12, color: "#64748b", marginTop: 8 }}>{t("{d} 天內沒有行程。", { d: span })}</div>;
  return (
    <div style={{ marginTop: 6 }}>
      {days.map((d) => (
        <div key={d} style={{ display: "flex", gap: 12, padding: "5px 0", borderTop: "1px solid #1e293b" }}>
          <div style={{ width: 78, flexShrink: 0, fontSize: 12, fontWeight: 600, color: d === today ? "#fbbf24" : "#94a3b8" }}>{label(d)}</div>
          <div style={{ flex: 1 }}>
            {events.filter((e) => e.day === d).sort((a, b) => (b.allDay - a.allDay) || a.start - b.start).map((e, i) => (
              <div key={i} style={{ fontSize: 13, color: "#e2e8f0", lineHeight: 1.7, display: "flex", gap: 8 }}>
                <span style={{ width: 40, color: "#94a3b8", fontFamily: "'JetBrains Mono', monospace", fontSize: 12 }}>{e.allDay ? t("全天") : e.time}</span>
                <span style={{ color: calColor(e) }}>●</span>
                <span style={{ flex: 1 }}>{e.title}{e.location && <span style={{ ...sub, fontSize: 12 }}>（{e.location}）</span>}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
