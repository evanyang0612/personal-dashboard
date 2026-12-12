// ── 🏠 主面板：各子頁的摘要，點卡片進子頁 ─────────────────────────────────────
const SECTIONS = [
  ["home", tk("🏠 主面板")],
  ["stocks", tk("📈 股票")],
  ["spending", tk("💳 支出")],
  ["news", tk("📰 新聞")],
  ["calendar", tk("📅 行程")],
  ["weather", tk("🌤️ 天氣")],
  ["todos", tk("📌 待辦")],
  ["mail", tk("📧 郵件")],
  ["quotes", tk("📜 名言")],
  ["residency", tk("🇯🇵 永住")],
];
// 頁籤列右邊的常用網站 (開新分頁；面板在哪個 Chrome 設定檔就用那個設定檔開)
// icon = 各網站的 favicon，存在 public/icons/ (不用每次連外部抓)
const QUICK_LINKS = [
  ["chatgpt.com", "ChatGPT", "https://chatgpt.com/", true], // true = 白底黑字的 icon，反白成深色
  ["mail.google.com", "Gmail", "https://mail.google.com/mail/u/0/"],
  ["calendar.google.com", tk("Google 日曆"), "https://calendar.google.com/calendar/u/0/r"],
  ["github.com", "GitHub", "https://github.com/", true],
  ["interactivebrokers.com", "IBKR", "https://www.interactivebrokers.com/sso/Login"],
  ["esunsec.com.tw", tk("玉山證券"), "https://www.esunsec.com.tw/"],
  ["schwab.com", "Schwab", "https://client.schwab.com/"],
];
const sectionFromHash = () => {
  const h = (typeof location !== "undefined" ? location.hash : "").replace("#", "");
  return SECTIONS.some(([k]) => k === h) ? h : "home";
};

function useJson(url, everyMs) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!url) return; // url = null → 不抓 (例：功能沒開)
    let alive = true;
    const load = () => fetch(url + (url.includes("?") ? "&" : "?") + "_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null)).then((d) => alive && d && setData(d)).catch(() => {});
    load();
    const t = everyMs ? setInterval(load, everyMs) : null;
    return () => { alive = false; if (t) clearInterval(t); };
  }, [url]);
  return data;
}

function HomeTile({ icon, title, onClick, children, accent, hint }) {
  return (
    <div onClick={onClick}
      style={{ background: "#111827", border: `1px solid ${accent || "#1e293b"}`, borderRadius: 12, padding: "14px 18px", cursor: "pointer", minHeight: 120 }}>
      <div style={{ display: "flex", alignItems: "baseline", marginBottom: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: "#e2e8f0" }}>{icon} {title}</span>
        <span style={{ marginLeft: "auto", fontSize: 11, color: "#64748b" }}>{hint || t("查看 →")}</span>
      </div>
      {children}
    </div>
  );
}

// 名言佳句：今天那一句 (內建 + 自己加的，見 quotes.jsx)；點卡片進名言頁看全部
function QuoteTile({ go }) {
  const saved = useJson("/api/quotes");
  const list = allQuotes(saved);
  if (!list.length) return null;
  const q = list[window.quoteOfDay(todayIso(), list)];
  return (
    <HomeTile icon="📜" title={t("名言佳句")} onClick={() => go("quotes")}>
      <div style={{ fontSize: 16, lineHeight: 1.75, color: "#e2e8f0", fontFamily: QUOTE_FONT, letterSpacing: LANG === "zh" && q.zh ? 1 : 0 }}>
        {quoteText(q)}
      </div>
      {quoteBy(q) && <div style={{ fontSize: 12, color: "#64748b", marginTop: 6, textAlign: "right" }}>— {quoteBy(q)}</div>}
      {quotePlain(q) && <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.7, marginTop: 6 }}>{quotePlain(q)}</div>}
    </HomeTile>
  );
}

function HomeView({ go, assets }) {
  const cal = useJson("/api/calendar?days=2", 15 * 60 * 1000);
  const todo = useJson("/api/todos", 5 * 60 * 1000);
  const news = useJson("/data/news.json");
  const spend = useJson("/api/spending");
  const trading = !!window.FEATURES?.trading; // 交易建議是私人模組
  const plan = useJson(trading ? "/api/plan" : null, 10 * 60 * 1000);
  const mono = { fontFamily: "'JetBrains Mono', monospace" };
  const sub = { fontSize: 11, color: "#64748b" };
  const line = { fontSize: 13, color: "#cbd5e1", lineHeight: 1.75 };
  const muted = { fontSize: 12, color: "#64748b" };
  const usd = (x) => "$" + Math.round(x).toLocaleString("en-US");
  const pct = (x, d = 1) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%`);
  const tw = (x) => "NT$" + Math.round(x).toLocaleString("en-US");

  // 待辦
  const today = todo?.today;
  const open = (todo?.items || []).filter((x) => x.status === "open").sort((a, b) =>
    ((a.progress === "doing") !== (b.progress === "doing") ? (a.progress === "doing" ? -1 : 1) : !a.due !== !b.due ? (a.due ? -1 : 1) : a.due !== b.due ? (a.due < b.due ? -1 : 1) : a.createdAt - b.createdAt));
  const urgent = today ? open.filter((x) => x.due && x.due <= today) : [];
  const md = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;

  // 行程
  const evToday = (cal?.events || []).filter((e) => e.day === cal.today).sort((a, b) => (b.allDay - a.allDay) || a.start - b.start);
  const evTomorrow = (cal?.events || []).filter((e) => e.day > (cal?.today || ""));
  const CAL_COLOR = { 個人: "#60a5fa", 公司: "#c084fc" };

  // 交易建議：成立、沒買、沒在間隔期的批次
  const ready = [];
  for (const [mk, name] of [["tw", t("台股")], ["us", t("美股")]]) {
    for (const b of plan?.[mk]?.tranches || []) if (b.ok && !b.done && !b.waitUntil) ready.push(t("{m}第 {n} 批", { m: name, n: b.n }));
    for (const b of plan?.[mk]?.vturn || []) if (b.ok && !b.done && !b.waitUntil) ready.push(t("{m} V 轉第 {n} 段", { m: name, n: b.n }));
  }

  // 支出：這個月
  const month = spend?.months?.[0];
  const sm = month ? spend.summaries[month] : null;

  const nday = news?.days?.[0];
  const wx = useJson("/api/weather", 30 * 60 * 1000);
  const mail = useJson("/api/mail", 5 * 60 * 1000);
  const mailRed = (mail?.items || []).filter((x) => x.level === "red" && !x.handled);
  const mailYellow = (mail?.items || []).filter((x) => x.level === "yellow" && Date.now() - x.date < 86400000);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 14, marginBottom: 20 }}>
      <HomeTile icon={wx?.current?.icon || "🌤️"} title={wx?.location ? `${t("天氣")} · ${t(wx.location.name)}${wx.location.auto ? t("（📍 自動偵測）") : ""}` : t("天氣")}
        onClick={() => go("weather")}
        accent={wx?.days?.[0]?.pop >= (wx?.rainPct ?? 50) ? "#60a5fa66" : undefined}>
        {!wx || wx.status !== "ok" ? <div style={muted}>{wx ? t("抓不到天氣") : t("載入中…")}</div> : (
          <>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
              <span style={{ fontSize: 28, fontWeight: 700, color: "#f1f5f9", ...mono }}>{wx.current.temp}°</span>
              <span style={line}>{t(wx.current.text)} · {t("體感 {n}°", { n: wx.current.feels })}</span>
            </div>
            <div style={line}>
              {t("今天 {lo}–{hi}°C · 降雨 {pop}%", { lo: wx.days[0].min, hi: wx.days[0].max, pop: wx.days[0].pop ?? "—" })}
              {wx.days[0].pop >= wx.rainPct && <span style={{ color: "#60a5fa" }}>　{t("☂️ 記得帶傘")}</span>}
            </div>
            {wx.rain?.[0] && <div style={{ ...muted, color: "#60a5fa" }}>🌧️ {rainLine(wx.rain[0], wx.today)}</div>}
            <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
              {wx.days.slice(1, 7).map((d) => (
                <div key={d.date} style={{ textAlign: "center", fontSize: 11, color: "#94a3b8", minWidth: 36 }}>
                  <div>{wdName(d.date)}</div>
                  <div style={{ fontSize: 16 }}>{d.icon}</div>
                  <div style={mono}>{d.max}°/{d.min}°</div>
                  {d.pop >= wx.rainPct && <div style={{ color: "#60a5fa" }}>{d.pop}%</div>}
                </div>
              ))}
            </div>
          </>
        )}
      </HomeTile>

      <HomeTile icon="💰" title={t("資產")} onClick={() => go("stocks")}>
        {assets.totalUSD > 0 ? (
          <>
            <div style={{ fontSize: 28, fontWeight: 700, color: "#f1f5f9", ...mono }}>{usd(assets.totalUSD)}</div>
            <div style={{ ...line, marginTop: 4 }}>
              {t("股票今天")}{" "}
              <b style={{ ...mono, color: assets.dayUSD >= 0 ? "#4ade80" : "#f87171" }}>
                {assets.dayReady ? `${assets.dayUSD >= 0 ? "+" : "−"}${usd(Math.abs(assets.dayUSD))}` : "—"}
              </b>
              {assets.ytd != null && <> · {t("今年持股")} <b style={{ ...mono, color: assets.ytd >= 0 ? "#4ade80" : "#f87171" }}>{pct(assets.ytd)}</b></>}
            </div>
            <div style={muted}>{t("股票")} {pct(assets.stockPct, 0).replace("+", "")} · {t("約當現金")} {pct(assets.cashEquivPct, 0).replace("+", "")} · {t("現金")} {pct(assets.cashPct, 0).replace("+", "")}</div>
          </>
        ) : <div style={muted}>{t("載入中…")}</div>}
      </HomeTile>

      {trading && (
      <HomeTile icon="🧭" title={t("交易建議")} onClick={() => go("stocks")} accent={ready.length ? "#fbbf2466" : undefined}>
        {plan?.regime ? (
          <>
            <div style={line}>
              {t("台股")} <b>{plan.regime.tw?.label || "—"}</b> · {t("美股")} <b>{plan.regime.us?.label || "—"}</b> · {t("目標水位")} <b style={mono}>{Math.round((plan.regime.target || 0) * 100)}%</b>
            </div>
            {ready.length
              ? <div style={{ ...line, color: "#fbbf24" }}>{t("成立、還沒買：")}{ready.join("、")}</div>
              : <div style={muted}>{t("目前沒有成立的買回批次")}</div>}
          </>
        ) : <div style={muted}>{t("載入中…")}</div>}
      </HomeTile>
      )}

      {/* 今天、明天都沒有行程就不顯示 (礙眼) */}
      {!(cal && cal.calendars.some((c) => c.configured) && !evToday.length && !evTomorrow.length) && (
      <HomeTile icon="📅" title={t("今天行程")} onClick={() => go("calendar")}>
        {!cal ? <div style={muted}>{t("載入中…")}</div>
          : !cal.calendars.some((c) => c.configured) ? <div style={muted}>{t("還沒設定日曆")}</div>
          : (
            <>
              {evToday.length === 0 && <div style={muted}>{t("今天沒有行程")}</div>}
              {evToday.slice(0, 6).map((e, i) => (
                <div key={i} style={{ ...line, display: "flex", gap: 8 }}>
                  <span style={{ ...mono, fontSize: 12, color: "#94a3b8", width: 40 }}>{e.allDay ? t("全天") : e.time}</span>
                  <span style={{ color: CAL_COLOR[e.cal] || "#94a3b8" }}>●</span>
                  <span style={{ flex: 1 }}>{e.title}</span>
                </div>
              ))}
              {evToday.length > 6 && <div style={muted}>{t("…還有 {n} 個", { n: evToday.length - 6 })}</div>}
              <div style={{ ...sub, marginTop: 4 }}>{t("明天 {n} 個", { n: evTomorrow.length })}</div>
            </>
          )}
      </HomeTile>
      )}

      <HomeTile icon="📌" title={t("待辦")} onClick={() => go("todos")} accent={urgent.length ? "#f8717166" : undefined}>
        {!todo ? <div style={muted}>{t("載入中…")}</div> : (
          <>
            <div style={sub}>{t("{n} 項", { n: open.length })}{urgent.length ? <span style={{ color: "#f87171" }}> · {t("{n} 項今天到期或逾期", { n: urgent.length })}</span> : ""}</div>
            {open.slice(0, 5).map((x) => (
              <div key={x.id} style={{ ...line, display: "flex", gap: 8 }}>
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {x.progress === "doing" ? "🔵 " : ""}{x.source === "auto" ? "🤖 " : ({ life: "🏠 ", work: "💻 " }[x.list] || "")}{x.title}
                </span>
                {x.due && <span style={{ fontSize: 12, color: x.due < today ? "#f87171" : x.due === today ? "#fbbf24" : "#64748b" }}>{x.due < today ? t("逾期 {d}", { d: md(x.due) }) : x.due === today ? t("今天") : md(x.due)}</span>}
              </div>
            ))}
            {open.length > 5 && <div style={muted}>{t("…還有 {n} 項", { n: open.length - 5 })}</div>}
          </>
        )}
      </HomeTile>

      {/* 沒有要處理的信就不顯示 (礙眼) */}
      {mailRed.length > 0 && (
      <HomeTile icon="📧" title={t("郵件")} onClick={() => go("mail")} accent="#f8717166">
        {(
          <>
            <div style={sub}>{t("🔴 還沒處理 {r} 封 · 今天 🟡 {y} 封", { r: mailRed.length, y: mailYellow.length })}</div>
            {mailRed.slice(0, 5).map((x) => (
              <div key={x.id} style={{ ...line, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {x.replied ? "↩️ " : "🔴 "}<b>{x.from || x.fromAddr}</b>　{x.summary}
              </div>
            ))}
          </>
        )}
      </HomeTile>
      )}

      <HomeTile icon="📰" title={t("新聞")} onClick={() => go("news")}>
        {!nday ? <div style={muted}>{t("還沒有新聞")}</div> : (
          <>
            <div style={sub}>{t("{d} 早報", { d: nday.date.slice(5).replace("-", "/") })}</div>
            {(nday.overview || []).map((o, i) => <div key={i} style={line}><span style={{ color: "#60a5fa", marginRight: 6 }}>{i + 1}</span>{o}</div>)}
          </>
        )}
      </HomeTile>

      <HomeTile icon="💳" title={t("支出")} onClick={() => go("spending")}>
        {!sm ? <div style={muted}>{spend ? t("還沒有資料") : t("載入中…")}</div> : (
          <>
            <div style={sub}>{t("{m}到目前", { m: monthName(month) })}</div>
            <div style={{ fontSize: 24, fontWeight: 700, color: "#f1f5f9", ...mono }}>{tw(sm.total)}</div>
            <div style={muted}>{t("{n} 筆", { n: sm.count })} · {sm.byCategory.slice(0, 3).map((c) => `${t(c.category)} ${tw(c.amount)}`).join(" · ")}</div>
          </>
        )}
      </HomeTile>

      <QuoteTile go={go} />
    </div>
  );
}

