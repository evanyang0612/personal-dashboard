// ── 散戶情緒面板 (資料：public/data/sentiment.json，由 scripts/sentiment.js 每天早上產生) ──
// 分數 0 極度恐慌 – 100 極度貪婪；分區與 lib/sentiment.js 的 ZONES 一致 (照 CNN：25 / 45 / 55 / 75)。
const SENT_ZONES = [
  { key: "extreme_fear",  max: 25,  label: tk("極度恐慌"), icon: "😱", color: "#ef4444" },
  { key: "fear",          max: 45,  label: tk("恐慌"),     icon: "😟", color: "#f97316" },
  { key: "neutral",       max: 55,  label: tk("中性"),     icon: "😐", color: "#94a3b8" },
  { key: "greed",         max: 75,  label: tk("貪婪"),     icon: "😏", color: "#84cc16" },
  { key: "extreme_greed", max: 101, label: tk("極度貪婪"), icon: "🤑", color: "#22c55e" },
];
const sentZone = (x) =>
  x == null ? null : SENT_ZONES.find((z) => (z.key === "extreme_fear" ? x <= z.max : x < z.max));
// 散戶情緒是反指標 — 依目前看的帳給對應的讀法
const SENT_ACTION = {
  extreme_fear:  { long: tk("反指標偏多：長線可對觀察名單 🧺 分批承接"), swing: tk("反指標偏多，但短線仍等右側訊號，別搶反彈"), all: tk("反指標偏多：長線分批承接、短線等右側訊號") },
  extreme_greed: { long: tk("反指標偏空：長線暫停加碼"),                  swing: tk("反指標偏空：收緊停損、別追高"),               all: tk("反指標偏空：長線暫停加碼、短線收緊停損") },
};

function SentimentSpark({ values }) {
  const w = 140, h = 30;
  const pts = values.map((v, i) => [values.length > 1 ? (i / (values.length - 1)) * w : w / 2, h - (v / 100) * h]);
  const y = (v) => h - (v / 100) * h;
  return (
    <svg width={w} height={h} style={{ display: "block" }} aria-label={t("近 30 天情緒走勢")}>
      <line x1="0" x2={w} y1={y(25)} y2={y(25)} stroke="#7f1d1d" strokeDasharray="2 3" />
      <line x1="0" x2={w} y1={y(75)} y2={y(75)} stroke="#14532d" strokeDasharray="2 3" />
      {pts.length > 1 && <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="#60a5fa" strokeWidth="1.5" />}
      {pts.length > 0 && <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.5" fill="#60a5fa" />}
    </svg>
  );
}

function SentimentCard({ mkt, rows, book }) {
  const latest = rows[rows.length - 1];
  const m = latest?.markets?.[mkt];
  const name = mkt === "TW" ? `🇹🇼 ${t("台股")}` : `🇺🇸 ${t("美股")}`;
  const retailSrc = t("PTT Stock 版"); // 美股沒有散戶發言來源，只看數據
  if (!m) {
    return (
      <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: "1px solid #1e293b", color: "#475569", fontSize: 12 }}>
        {name} · {t("今天沒有資料")}
      </div>
    );
  }
  const score = m.final.score;
  const z = sentZone(score);
  const action = SENT_ACTION[z.key]?.[book];
  const spark = rows.slice(-30).map((r) => r.markets?.[mkt]?.final?.score).filter((v) => v != null);
  const sub = { fontSize: 11, color: "#64748b" };
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${z.key.startsWith("extreme") ? z.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{name}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{Math.round(score)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color }}>{z.icon} {t(z.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <SentimentSpark values={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 天", { n: spark.length })} · {latest.date}</div>
        </div>
      </div>
      {/* 0–100 刻度 */}
      <div style={{ position: "relative", height: 6, borderRadius: 3, margin: "8px 0 10px",
        background: "linear-gradient(90deg,#ef4444 0%,#f97316 30%,#94a3b8 50%,#84cc16 70%,#22c55e 100%)" }}>
        <div style={{ position: "absolute", left: `calc(${score}% - 2px)`, top: -3, width: 4, height: 12, borderRadius: 2, background: "#f1f5f9" }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        {mkt === "TW" && <span style={sub}>{t("散戶怎麼說")}</span>}
        {mkt === "TW" && <span>
          {m.retail
            ? <><b style={{ ...mono, color: sentZone(m.retail.score).color }}>{m.retail.score}</b> <span style={sub}>{retailSrc} · {t("{n} 篇", { n: m.retail.posts })}{m.retail.pushes ? ` · ${t("推 {up} / 噓 {down}", { up: m.retail.pushes.up, down: m.retail.pushes.down })}` : ""}</span></>
            : <span style={{ color: "#475569" }}>— {{ ptt: t("今天 PTT 抓取失敗"), llm: t("Claude 評分失敗") }[m.retailMissing] || t("尚未啟用（需要 Claude 金鑰）")}</span>}
        </span>}
        <span style={sub}>{t("市場怎麼做")}</span>
        <span>
          {m.market
            ? <><b style={{ ...mono, color: sentZone(m.market.score).color }}>{Math.round(m.market.score)}</b>{" "}
                <span style={sub}>
                  {m.market.parts.map((p) => (p.unit === "level"
                    ? `${t(p.label)} ${p.value.toFixed(1)}${p.value >= 30 ? t("（≥30 好買點）") : ""}`
                    : `${t(p.label)} ${p.value >= 0 ? "+" : ""}${(p.value * 100).toFixed(1)}%`)).join(" · ")}
                </span></>
            : <span style={{ color: "#475569" }}>—</span>}
        </span>
      </div>
      {m.final.divergence && (
        <div style={{ marginTop: 8, fontSize: 11, color: "#fbbf24" }}>
          {t("⚠️ 背離：")}{m.final.divergence === "retail_hotter" ? t("嘴上比數據樂觀 — 散戶喊多、資金在撤") : t("嘴上比數據悲觀 — 散戶喊空、資金沒跑")}
        </div>
      )}
      {m.retail?.summary && <div style={{ marginTop: 8, fontSize: 12, color: "#cbd5e1", lineHeight: 1.5 }}>{m.retail.summary}</div>}
      {m.retail && (m.retail.bullish?.length > 0 || m.retail.bearish?.length > 0) && (
        <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: 4 }}>
          {(m.retail.bullish || []).map((tag) => <span key={"b" + tag} style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "#052e16", color: "#4ade80" }}>▲ {tag}</span>)}
          {(m.retail.bearish || []).map((tag) => <span key={"s" + tag} style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "#450a0a", color: "#f87171" }}>▼ {tag}</span>)}
        </div>
      )}
      {action && <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {t(action)}</div>}
    </div>
  );
}

// ── 融資去槓桿 (資料：public/data/margin.json，scripts/margin.js 每天早上更新) ──
// 門檻來自 2014–2026 回測：4 週 ≤ −12% 第一批、8 週 ≤ −20% 第二批；融資暴增歷史上不是賣點。
const MARGIN_STAGE = {
  capitulation_full: { label: tk("全面去槓桿"), icon: "🩸", color: "#ef4444", action: tk("歷史上最強的買點（8 週 ≤ −20%）：可加碼第二批") },
  capitulation:      { label: tk("斷頭潮"),     icon: "🔻", color: "#f97316", action: tk("4 週 ≤ −12%：可以開始分批承接第一批（之後常還會再跌一段）") },
  deleveraging:      { label: tk("去槓桿中"),   icon: "📉", color: "#fbbf24", action: tk("還不到買點：整理名單，不追殺") },
  leveraging:        { label: tk("槓桿快速增加"), icon: "📈", color: "#22c55e", action: tk("散戶借錢加碼中 — 歷史上多半是多頭動能，不是賣出訊號") },
  normal:            { label: tk("正常"),       icon: "·",  color: "#94a3b8", action: tk("融資沒有異常變化") },
};
const yi = (v) => Math.round(v / 1e5).toLocaleString(); // 仟元 → 億
const md = (ymd) => `${ymd.slice(4, 6)}/${ymd.slice(6, 8)}`;
const pctTxt = (x) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);

function MarginSpark({ series }) {
  const w = 140, h = 30;
  const vs = series.map((p) => p.value);
  const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const pts = vs.map((v, i) => [vs.length > 1 ? (i / (vs.length - 1)) * w : w / 2, h - 2 - ((v - lo) / span) * (h - 4)]);
  return (
    <svg width={w} height={h} style={{ display: "block" }} aria-label={t("近 60 個交易日融資餘額")}>
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="#fbbf24" strokeWidth="1.5" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.5" fill="#fbbf24" />
    </svg>
  );
}

function MarginCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const st = MARGIN_STAGE[g.stage] || MARGIN_STAGE.normal;
  const sub = { fontSize: 11, color: "#64748b" };
  const first = g.thresholds.first; // −0.12
  const fill = Math.max(0, Math.min(1, g.ch4w / first)); // 0 → 已到 −12%
  const spark = data.series.slice(-60);
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.stage.startsWith("capitulation") ? st.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇹🇼 融資去槓桿 · 4 週變化")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: st.color }}>{pctTxt(g.ch4w)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: st.color, whiteSpace: "nowrap" }}>{st.icon} {t(st.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 個交易日", { n: spark.length })} · {md(g.date)}</div>
        </div>
      </div>
      {/* 0% → −12% 進度：滿了就是第一批買點 */}
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "#1e293b" }}>
          <div style={{ width: `${fill * 100}%`, height: "100%", borderRadius: 3, background: fill >= 1 ? "#f97316" : "#fbbf24" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>0%</span><span>{t("−12% 第一批")}</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>{t("融資餘額")}</span>
        <span><b style={mono}>{t("{v} 億", { v: yi(g.value) })}</b> <span style={sub}>{t("距高點 {p}（{d} {v} 億）", { p: pctTxt(g.fromPeak), d: md(g.peak.date), v: yi(g.peak.value) })}</span></span>
        <span style={sub}>{t("離第一批")}</span>
        <span>{g.toFirst > 0 ? <>{t("還要再減")} <b style={mono}>{t("{v} 億", { v: yi(g.toFirst) })}</b></> : <b style={{ color: "#f97316" }}>{t("已達 −12%")}</b>}</span>
        {g.biggestDrop && <>
          <span style={sub}>{t("最大單日")}</span>
          <span><b style={mono}>−{t("{v} 億", { v: yi(-g.biggestDrop.amount) })}</b> <span style={sub}>{md(g.biggestDrop.date)}（{pctTxt(g.biggestDrop.pct)}）</span></span>
        </>}
        <span style={sub}>{t("8 週")}</span>
        <span style={sub}>{pctTxt(g.ch8w)}{g.toSecond != null && (g.toSecond > 0 ? ` · ${t("離 −20% 第二批還要再減 {v} 億", { v: yi(g.toSecond) })}` : ` · ${t("已達 −20% 第二批")}`)}</span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: st.color }}>→ {t(st.action)}</div>
    </div>
  );
}

// ── 大盤融資維持率 (資料：margin.json 的 maint 欄位，scripts/margin.js 用 MI_MARGN + MI_INDEX 算) ──
// 作者的經驗區間 (未回測)：≤140 中長期低點、≥180 相對高點；130 是個別戶追繳線。
const MAINT_ZONE = {
  extreme: { label: tk("斷頭潮"),       icon: "🩸", color: "#ef4444", action: tk("大盤平均已到追繳線：大量融資戶被斷頭，歷史上極少見的低點區") },
  low:     { label: tk("中長期低點區"), icon: "🔻", color: "#f97316", action: tk("歷史上 130–140 是中長期低點：可以分批承接") },
  near:    { label: tk("接近低檔"),     icon: "⚠️", color: "#fbbf24", action: tk("離 140 不遠：準備好子彈、整理名單，還不急著出手") },
  neutral: { label: tk("中性"),         icon: "·",  color: "#94a3b8", action: tk("融資戶壓力不大") },
  high:    { label: tk("相對高點"),     icon: "📈", color: "#22c55e", action: tk("≥180 融資戶獲利豐厚、槓桿偏高：相對高點，別追") },
};

function MaintCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const z = MAINT_ZONE[g.zone] || MAINT_ZONE.neutral;
  const sub = { fontSize: 11, color: "#64748b" };
  const p = (r) => (r * 100).toFixed(1);
  const spark = data.series.slice(-250).map((x) => ({ date: x.date, value: x.ratio }));
  // 刻度 120% → 200%，標 130 / 140 / 180
  const LO = 1.2, HI = 2.0;
  const pos = (r) => `${Math.max(0, Math.min(1, (r - LO) / (HI - LO))) * 100}%`;
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.zone === "low" || g.zone === "extreme" ? z.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇹🇼 大盤融資維持率")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{p(g.ratio)}%</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {t(z.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 個交易日", { n: spark.length })} · {md(g.date)}</div>
        </div>
      </div>
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "linear-gradient(90deg, #ef4444 0 12.5%, #f97316 12.5% 25%, #fbbf24 25% 37.5%, #334155 37.5% 75%, #22c55e 75% 100%)" }}>
          <div style={{ position: "absolute", left: pos(g.ratio), top: -3, width: 2, height: 12, marginLeft: -1, background: "#e2e8f0" }} />
        </div>
        <div style={{ position: "relative", height: 14, ...sub, fontSize: 10, marginTop: 2 }}>
          {[1.3, 1.4, 1.8].map((r) => (
            <span key={r} style={{ position: "absolute", left: pos(r), transform: "translateX(-50%)" }}>{Math.round(r * 100)}</span>
          ))}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>{t("5 日")}</span>
        <span style={mono}>{g.ch5d == null ? "—" : t("{v} 個百分點", { v: `${g.ch5d >= 0 ? "+" : ""}${p(g.ch5d)}` })}</span>
        <span style={sub}>{g.days >= 250 ? t("一年") : t("近 {n} 日", { n: g.days })}</span>
        <span><span style={sub}>{t("高")}</span> <b style={mono}>{p(g.hi.ratio)}%</b> <span style={sub}>{md(g.hi.date)} · {t("低")}</span> <b style={mono}>{p(g.lo.ratio)}%</b> <span style={sub}>{md(g.lo.date)}</span></span>
        <span style={sub}>{t("離 140")}</span>
        <span>{g.toLow < 0 ? <>{t("融資股市值再跌")} <b style={mono}>{pctTxt(g.toLow)}</b> <span style={sub}>{t("（離 130 {p}）", { p: pctTxt(g.toCall) })}</span></> : <b style={{ color: z.color }}>{t("已在 140 以下")}</b>}</span>
        <span style={sub}>{t("融資")}</span>
        <span style={sub}>{t("市值 {mv} 億 ÷ 金額 {loan} 億 · 上市 · 區間為經驗值", { mv: yi(g.mvThousand), loan: yi(g.loanThousand) })}</span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {t(z.action)}</div>
    </div>
  );
}

// ── 台股成交量 / 價量 / 漲跌家數 (資料：margin.json 的 market 欄位，scripts/margin.js 同一份 MI_INDEX) ──
// 價量是經驗值、沒有回測：對前 20 日均量 ≥1.3× 爆量、<1× 量縮；漲跌幅 <0.5% 不判斷。
const PV_STATE = {
  panic:     { label: tk("爆量下殺"), icon: "🩸", color: "#ef4444", action: tk("恐慌賣壓湧出：常出現在急殺段後段，但要等跌停家數明顯減少才算賣壓出清") },
  quietDown: { label: tk("量縮下跌"), icon: "📉", color: "#f97316", action: tk("量縮不一定是賣壓耗盡：跌停鎖死、沒人承接時量也會縮，搭配跌停家數一起看") },
  thrust:    { label: tk("價漲量增"), icon: "💪", color: "#22c55e", action: tk("反彈有量、有資金承接：築底的必要條件之一，看上漲家數能不能連續多於下跌") },
  weakRally: { label: tk("價漲量縮"), icon: "🫥", color: "#fbbf24", action: tk("反彈沒人追：空頭裡的無量反彈，是減碼的機會，不是買點") },
  neutral:   { label: tk("量價平穩"), icon: "·",  color: "#94a3b8", action: tk("沒有明顯的價量訊號") },
};

function VolumeBars({ series }) {
  // 成交值長條：漲的日子綠、跌的日子紅；虛線是最新的 20 日均量
  const w = 140, h = 30;
  const hi = Math.max(...series.map((d) => d.value)) || 1;
  const bw = w / series.length;
  const last20 = series.slice(-21, -1);
  const avg = last20.length ? last20.reduce((a, d) => a + d.value, 0) / last20.length : null;
  const y = (v) => h - (v / hi) * (h - 2);
  return (
    <svg width={w} height={h} style={{ display: "block" }} aria-label={t("近期每日成交值")}>
      {series.map((d, i) => (
        <rect key={d.date} x={i * bw} width={Math.max(1, bw - 0.6)} y={y(d.value)} height={h - y(d.value)}
          fill={d.chgPct > 0 ? "#22c55e" : d.chgPct < 0 ? "#ef4444" : "#64748b"} opacity={i === series.length - 1 ? 1 : 0.65} />
      ))}
      {avg && <line x1="0" x2={w} y1={y(avg)} y2={y(avg)} stroke="#e2e8f0" strokeDasharray="2 2" strokeWidth="0.8" />}
    </svg>
  );
}

function VolumeCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const z = PV_STATE[g.pv] || PV_STATE.neutral;
  const sub = { fontSize: 11, color: "#64748b" };
  const b = g.breadth;
  const spark = data.series.slice(-60);
  const total = b.up + b.down + b.flat || 1;
  const yiTxt = (v) => Math.round(v).toLocaleString();
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.pv !== "neutral" ? z.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇹🇼 成交量 · 價量")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{g.ratio.toFixed(2)}×</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {t(z.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <VolumeBars series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 個交易日", { n: spark.length })} · {md(g.date)}</div>
        </div>
      </div>
      {/* 漲跌家數比例條 */}
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ display: "flex", height: 6, borderRadius: 3, overflow: "hidden", background: "#1e293b" }}>
          <div style={{ width: `${(b.up / total) * 100}%`, background: "#22c55e" }} />
          <div style={{ width: `${(b.flat / total) * 100}%`, background: "#475569" }} />
          <div style={{ width: `${(b.down / total) * 100}%`, background: "#ef4444" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>{t("漲 {up}（漲停 {lim}）", { up: b.up, lim: b.limitUp })}</span><span>{t("跌 {down}（跌停 {lim}）", { down: b.down, lim: b.limitDown })}</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>{t("成交值")}</span>
        <span><b style={mono}>{t("{v} 億", { v: yiTxt(g.value) })}</b> <span style={sub}>{t("20 日均 {avg} 億 · 加權 {c}（{p}）", { avg: yiTxt(g.avg20), c: Math.round(g.close).toLocaleString(), p: pctTxt(g.chgPct) })}</span></span>
        <span style={sub}>{t("跌停")}</span>
        <span><b style={mono}>{b.limitDown}</b> <span style={sub}>{t("家 · 5 日平均 {n} 家（從幾百家降到幾十家才算交易恢復）", { n: Math.round(b.limitDown5) })}</span></span>
        <span style={sub}>{t("漲跌量")}</span>
        <span>{g.upDownVol == null ? "—" : <><b style={mono}>{g.upDownVol.toFixed(2)}</b> <span style={sub}>{t("近 20 日上漲日均量 ÷ 下跌日均量（<1 賣壓主導）")}</span></>}</span>
        <span style={sub}>{t("廣度")}</span>
        <span><b style={mono}>{b.upDays10}/10</b> <span style={sub}>{t("近 10 日上漲家數多於下跌的天數 · 上市股票")}</span></span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {t(z.action)}</div>
    </div>
  );
}

// ── 正 2 融資 (資料：margin.json 的 lev 欄位，scripts/margin.js 同一支 API 順便抓) ──
// 門檻是啟發式、沒有回測：5 日 ≥ +10% 未爆彈、距高點 ≤ −10% 斷頭中、≤ −30% 槓桿洗清。
const LEV_STAGE = {
  flushed:   { label: tk("槓桿洗清"),   icon: "🧹", color: "#22c55e", action: tk("正 2 融資已從高點減少 3 成以上：指數若不再破底，是比較安全的加碼點") },
  unwinding: { label: tk("斷頭中"),     icon: "🔻", color: "#f97316", action: tk("正 2 融資開始被砍：賣壓正在出清，還沒洗乾淨前不急著全押") },
  piling:    { label: tk("逆勢加槓桿"), icon: "💣", color: "#ef4444", action: tk("散戶融資買正 2 暴增：大盤再跌就是下一波斷頭賣壓，未爆彈") },
  normal:    { label: tk("正常"),       icon: "·",  color: "#94a3b8", action: tk("正 2 融資沒有異常變化") },
};
const zhang = (v) => (v >= 1e4 ? t("{v} 萬", { v: (v / 1e4).toFixed(1) }) : v.toLocaleString());

function LevCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const st = LEV_STAGE[g.stage] || LEV_STAGE.normal;
  const sub = { fontSize: 11, color: "#64748b" };
  const spark = data.series.slice(-60).map((p) => ({ date: p.date, value: p.total }));
  // 距高點 0% → −30% 進度：滿了就是槓桿洗清
  const fill = Math.max(0, Math.min(1, g.fromPeak / g.thresholds.flushed));
  const main = ["00631L", "00685L"].filter((k) => g.units[k] != null);
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.stage !== "normal" ? st.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇹🇼 正 2 融資 · 5 日變化")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: st.color }}>{pctTxt(g.ch5d)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: st.color, whiteSpace: "nowrap" }}>{st.icon} {t(st.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 個交易日", { n: spark.length })} · {md(g.date)}</div>
        </div>
      </div>
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "#1e293b" }}>
          <div style={{ width: `${fill * 100}%`, height: "100%", borderRadius: 3, background: fill >= 1 ? "#22c55e" : "#f97316" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>{t("距高點 {p}", { p: pctTxt(g.fromPeak) })}</span><span>{t("−30% 洗清")}</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>{t("四檔合計")}</span>
        <span><b style={mono}>{t("{v} 張", { v: zhang(g.total) })}</b> <span style={sub}>{t("高點 {d} {v} 張", { d: md(g.peak.date), v: zhang(g.peak.total) })}</span></span>
        {main.map((k) => (
          <React.Fragment key={k}>
            <span style={sub}>{k}</span>
            <span style={mono}>{t("{v} 張", { v: zhang(g.units[k]) })}</span>
          </React.Fragment>
        ))}
        <span style={sub}>{t("20 日")}</span>
        <span style={sub}>{pctTxt(g.ch20d)} · {t("門檻為經驗值，未經回測")}</span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: st.color }}>→ {t(st.action)}</div>
    </div>
  );
}

// ── 散戶投降檢查表 (資料：public/data/capitulation.json，scripts/capitulation.js 每天早上更新) ──
// 核心三項兩項成立 = 投降；再加爆量長下影線且 3 日不破低 = 止跌確認。門檻為經驗值，未經回測。
const CAP_VERDICT = {
  confirmed:    { label: tk("投降 + 止跌確認"), icon: "🏳️", color: "#22c55e", action: tk("賣壓出清且低點守住：可動用第二批子彈") },
  capitulation: { label: tk("投降中"),         icon: "🏳️", color: "#84cc16", action: tk("核心訊號成立：可動用第一批子彈，等止跌確認再加碼") },
  watch:        { label: tk("接近投降"),       icon: "⚠️", color: "#f59e0b", action: tk("一項成立：準備好子彈，還不急著出手") },
  none:         { label: tk("恐慌未投降"),     icon: "⏳", color: "#94a3b8", action: tk("散戶還沒認輸：別搶反彈") },
};
const CANDLE_TXT = { none: tk("近 10 日沒有"), pending: tk("已出現，等 3 日不破低"), held: tk("已確認"), broken: tk("出現過但被跌破") };

function CapCard({ data }) {
  if (!data?.items) return null;
  const v = CAP_VERDICT[data.verdict] || CAP_VERDICT.none;
  const sub = { fontSize: 11, color: "#64748b" };
  const fmt = (it) => {
    if (it.value == null) return "—";
    if (it.key === "sentiment") return t("{v}（門檻 ≤{x}）", { v: Math.round(it.value), x: it.target });
    if (it.key === "candle") return t(CANDLE_TXT[it.value] || it.value);
    return t("{v}（門檻 {x}）", { v: pctTxt(it.value), x: pctTxt(it.target) });
  };
  const td = data.candle?.today;
  const pts = (x) => Math.round(x).toLocaleString();
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${data.verdict !== "none" ? v.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇹🇼 散戶投降檢查表")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: v.color }}>{data.core}/3</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: v.color, whiteSpace: "nowrap" }}>{v.icon} {t(v.label)}</span>
          </div>
        </div>
        <div style={{ ...sub, fontSize: 10, textAlign: "right" }}>{t("加權 {d}", { d: md(data.index.date) })}<br /><b style={{ ...mono, fontSize: 13, color: "#e2e8f0" }}>{pts(data.index.close)}</b></div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 8px", fontSize: 12, marginTop: 8 }}>
        {data.items.map((it) => (
          <React.Fragment key={it.key}>
            <span>{it.ok ? "✅" : it.core ? "❌" : "▫️"}</span>
            <span><span style={{ color: it.core ? "#e2e8f0" : "#94a3b8" }}>{t(it.label)}</span> <span style={{ ...sub, ...mono }}>{fmt(it)}</span></span>
          </React.Fragment>
        ))}
      </div>
      {td && <div style={{ ...sub, marginTop: 4 }}>{t("今日 K 線：量 {vol}（≥1.5×）· 收在當日區間 {pos}（≥60%）", { vol: td.volRatio != null ? td.volRatio.toFixed(2) + "×" : "—", pos: td.closePos != null ? Math.round(td.closePos * 100) + "%" : "—" })}</div>}
      {data.callLines?.length > 0 && <div style={{ marginTop: 8 }}>
        <div style={{ ...sub, marginBottom: 2 }}>{t("正 2 融資追繳線（融資 6 成、維持率 130%，指數 ≈ 正 2 跌幅 ÷ 2）")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "2px 10px", fontSize: 12 }}>
          {data.callLines.map((l) => (
            <React.Fragment key={l.key}>
              <span style={sub}>{l.label}</span>
              <span style={{ ...sub, ...mono }}>{t("成本 {c}", { c: l.cost.toFixed(2) })}</span>
              <b style={{ ...mono, textAlign: "right", color: l.index ? "#f97316" : "#64748b" }}>{l.index ? pts(l.index) : t("已破線")}</b>
            </React.Fragment>
          ))}
        </div>
      </div>}
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: v.color }}>→ {t(v.action)}</div>
    </div>
  );
}

// ── 半導體抄底 (資料：public/data/semis.json，scripts/semis.js 每天早上更新) ──
// SOXX 2012–2026 谷底：跌幅 −25%~−46%、150 日線乖離 −18%~−28%；10–15% 回檔一年好幾次不算。
const SEMI_STAGE = {
  confirmed:  { label: tk("止跌確認"),   icon: "✅", color: "#22c55e", action: tk("第 3 批：底部確認，買完剩下的部位；之後把 ETF 換成週線轉強的龍頭") },
  tranche2:   { label: tk("第 2 批買點"), icon: "🩸", color: "#ef4444", action: tk("跟過去深跌谷底一樣深：可以買第 2 批") },
  tranche1:   { label: tk("第 1 批買點"), icon: "🔻", color: "#f97316", action: tk("到了歷史谷底區的入口：可以先買 1/3（之後常還會再跌一段）") },
  bear:       { label: tk("空頭"),       icon: "📉", color: "#fbbf24", action: tk("跌幅夠了但乖離還不夠深：還沒恐慌，資金先放 BOXX 等") },
  correction: { label: tk("回檔"),       icon: "↘️", color: "#94a3b8", action: tk("10–20% 回檔一年好幾次，不是循環底部") },
  normal:     { label: tk("正常"),       icon: "·",  color: "#94a3b8", action: tk("距高點不到 10%") },
};

function SemiCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const st = SEMI_STAGE[g.stage] || SEMI_STAGE.normal;
  const sub = { fontSize: 11, color: "#64748b" };
  const t1dev = g.thresholds.t1.dev; // −0.18
  const fill = Math.max(0, Math.min(1, g.dev150 / t1dev)); // 0 → 乖離已到 −18%
  const spark = data.series.slice(-120).map((p) => ({ date: p.date, value: p.close }));
  const c = g.confirm;
  const chk = (ok, txt) => <span style={{ color: ok ? "#22c55e" : "#64748b" }}>{ok ? "✓" : "○"} {txt}</span>;
  const row = (name, tr) => (
    <>
      <span style={sub}>{name}</span>
      <span>{tr.hit
        ? <b style={{ color: st.color }}>{t("已觸發 {d}（{c}）", { d: md(tr.hit.date), c: tr.hit.close.toFixed(0) })}</b>
        : <><b style={mono}>{tr.price.toFixed(0)}</b> <span style={sub}>{t("還差 {p}", { p: pctTxt(tr.gap) })}</span></>}
      </span>
    </>
  );
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.stage.startsWith("tranche") || g.stage === "confirmed" ? st.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇺🇸 半導體抄底 · {s} 距高點", { s: data.symbol })}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: st.color }}>{pctTxt(g.drawdown)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: st.color, whiteSpace: "nowrap" }}>{st.icon} {t(st.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 個交易日", { n: spark.length })} · {md(g.date)}</div>
        </div>
      </div>
      {/* 150 日線乖離 0% → −18% 進度：滿了就是第 1 批 */}
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "#1e293b" }}>
          <div style={{ width: `${fill * 100}%`, height: "100%", borderRadius: 3, background: fill >= 1 ? "#f97316" : "#fbbf24" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>{t("150 日線乖離 {p}", { p: pctTxt(g.dev150) })}</span><span>{t("−18% 第 1 批")}</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>{t("收盤")}</span>
        <span><b style={mono}>{g.close.toFixed(2)}</b> <span style={sub}>{t("高點 {d} {p} · 150 日線 {ma}", { d: md(g.peak.date), p: g.peak.close.toFixed(0), ma: g.ma150.toFixed(0) })}</span></span>
        {row(t("第 {n} 批", { n: 1 }), g.tranches[0])}
        {row(t("第 {n} 批", { n: 2 }), g.tranches[1])}
        <span style={sub}>{t("第 {n} 批", { n: 3 })}</span>
        <span style={{ display: "flex", flexWrap: "wrap", gap: "0 8px" }}>
          {g.tranches[2].hit
            ? <b style={{ color: "#22c55e" }}>{t("已確認 {d}", { d: md(g.tranches[2].hit.date) })}</b>
            : <>{chk(c.aboveMa20, t("站上 MA20"))}{chk(c.ma20Rising, t("MA20 翻揚"))}{chk(c.lowAged, t("低點已過 {n}/10 天", { n: g.low60.daysAgo }))}</>}
        </span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: st.color }}>→ {t(st.action)}</div>
    </div>
  );
}

// ── 美股融資年增率 (資料：public/data/finra.json，scripts/finra.js 抓 FINRA 月資料，約晚 3–4 週) ──
// 1997–2026：≥ +40% 集中在 2000 / 2007 / 2021 頭部；從高點回落 20 個百分點 = 退潮；≤ −30% 大底附近。啟發式。
const FINRA_ZONE = {
  hot:          { label: tk("槓桿過熱"),   icon: "🔥", color: "#ef4444", action: tk("融資年增 ≥ 40%：2000 / 2007 / 2021 頭部附近的水準，別加槓桿") },
  rollover:     { label: tk("過熱後退潮"), icon: "↘️", color: "#f97316", action: tk("年增率從 40% 以上高點回落：歷史上頭部之後常見，降低曝險") },
  deleveraging: { label: tk("去槓桿中"),   icon: "📉", color: "#fbbf24", action: tk("融資年減 15% 以上：賣壓還在出清，還不是大底") },
  flush:        { label: tk("深度去槓桿"), icon: "🩸", color: "#22c55e", action: tk("融資年減 ≥ 30%：2002 / 2009 / 2022 大底附近的水準，可開始分批") },
  normal:       { label: tk("正常"),       icon: "·",  color: "#94a3b8", action: tk("槓桿沒有極端變化") },
};

function FinraYoyBars({ series }) {
  // 年增率長條：0 軸置中，±60% 滿格；標 +40% / −30% 兩條線
  const w = 140, h = 34, mid = h / 2, k = (h / 2 - 1) / 0.6;
  const bw = w / series.length;
  const y = (v) => mid - Math.max(-0.6, Math.min(0.6, v)) * k;
  return (
    <svg width={w} height={h} style={{ display: "block" }} aria-label={t("近 24 個月融資年增率")}>
      <line x1="0" x2={w} y1={y(0.4)} y2={y(0.4)} stroke="#ef444466" strokeDasharray="2 2" />
      <line x1="0" x2={w} y1={y(-0.3)} y2={y(-0.3)} stroke="#22c55e66" strokeDasharray="2 2" />
      {series.map((p, i) => (
        <rect key={p.month} x={i * bw + 0.5} width={Math.max(1, bw - 1)} y={Math.min(mid, y(p.yoy))} height={Math.abs(y(p.yoy) - mid) || 0.5}
          fill={p.yoy >= 0.4 ? "#ef4444" : p.yoy <= -0.3 ? "#22c55e" : p.yoy >= 0 ? "#64748b" : "#fbbf24"} />
      ))}
      <line x1="0" x2={w} y1={mid} y2={mid} stroke="#334155" />
    </svg>
  );
}

function FinraCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const z = FINRA_ZONE[g.zone] || FINRA_ZONE.normal;
  const sub = { fontSize: 11, color: "#64748b" };
  const tril = (m) => "$" + t("{v} 兆", { v: (m / 1e6).toFixed(2) }); // 百萬美元 → 兆
  const ym = (m) => m.replace("-", "/");
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.zone !== "normal" ? z.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇺🇸 美股融資 · 年增率")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{pctTxt(g.yoy)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {t(z.label)}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <FinraYoyBars series={g.yoySeries} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("近 {n} 個月", { n: g.yoySeries.length })} · {t("{m} 月底", { m: ym(g.month) })}</div>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12, marginTop: 8 }}>
        <span style={sub}>{t("融資借款")}</span>
        <span><b style={mono}>{tril(g.debit)}</b> <span style={sub}>{t("距高點 {p}（{m} {v}）", { p: pctTxt(g.fromPeak), m: ym(g.peak.month), v: tril(g.peak.debit) })}</span></span>
        <span style={sub}>{t("年增高點")}</span>
        <span><b style={mono}>{pctTxt(g.peakYoy.yoy)}</b> <span style={sub}>{ym(g.peakYoy.month)} · {t("已回落 {v} 個百分點", { v: ((g.peakYoy.yoy - g.yoy) * 100).toFixed(1) })}</span></span>
        {g.netCredit != null && <>
          <span style={sub}>{t("淨信用")}</span>
          <span style={sub}><span style={mono}>{tril(g.netCredit)}</span>{t("（閒置現金 − 融資，越負槓桿越高）")}</span>
        </>}
        {g.buyback && <>
          <span style={sub}>{t("美股買回")}</span>
          <span><b style={{ color: g.buyback.step === "positive" ? "#fbbf24" : "#22c55e" }}>{t(g.buyback.label)}</b> <span style={sub}>{t(g.buyback.action.split("：")[0])}</span></span>
        </>}
        <span style={sub}>{t("資料")}</span>
        <span style={sub}>{t("FINRA 月資料，晚 3–4 週 · 只看大環境，不抓買賣點")}</span>
      </div>
      {data.history?.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ ...sub, cursor: "pointer" }}>{t("歷次股災的年增率低點")}</summary>
          <div style={{ display: "grid", gridTemplateColumns: "auto auto auto 1fr", gap: "2px 10px", fontSize: 11, marginTop: 4 }}>
            <span style={sub}>{t("事件")}</span><span style={sub}>{t("前高")}</span><span style={sub}>{t("低點")}</span><span style={sub}>{t("對 S&P 底部")}</span>
            {data.history.map((r) => (
              <React.Fragment key={r.event}>
                <span style={{ color: "#cbd5e1" }}>{t(r.event)}</span>
                <span style={mono}>{pctTxt(r.peakYoy)}</span>
                <b style={{ ...mono, color: r.trough <= -0.3 ? "#22c55e" : "#94a3b8" }}>{pctTxt(r.trough)}</b>
                <span style={sub}>{ym(r.month)} · {r.lag === 0 ? t("同月") : r.lag < 0 ? t("早 {n} 個月", { n: -r.lag }) : t("晚 {n} 個月", { n: r.lag })}</span>
              </React.Fragment>
            ))}
          </div>
          <div style={{ ...sub, fontSize: 10, marginTop: 4 }}>{t("≤ −30% 只出現在大空頭；修正型只到 −11%~−17%。低點時間點不準，當確認條件用。")}</div>
        </details>
      )}
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {t(z.action)}</div>
    </div>
  );
}

// ── 景氣燈號 + 台股過熱 (資料：public/data/ndc.json，scripts/ndc.js 每天早上更新；判斷在 lib/ndc.js、lib/regime.js) ──
// 台股過熱 = 維持率近 26 週有 13 週 ≥180% 且 景氣連續紅燈 ≥3 顆。單看紅燈太早：2021、2026 都是亮了之後又漲 10 個月才見頂。
const NDC_LIGHT = {
  blue: { label: tk("藍燈"), color: "#3b82f6" }, yellowBlue: { label: tk("黃藍燈"), color: "#22d3ee" }, green: { label: tk("綠燈"), color: "#22c55e" },
  yellowRed: { label: tk("黃紅燈"), color: "#f59e0b" }, red: { label: tk("紅燈"), color: "#ef4444" },
};
function NdcCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const L = NDC_LIGHT[g.light] || NDC_LIGHT.green;
  const o = data.overheat;
  const sub = { fontSize: 11, color: "#64748b" };
  const ym = (m) => `${m.slice(2, 4)}/${+m.slice(5)}`;
  const hot = o?.hot;
  const ok = (b) => <span style={{ color: b ? "#ef4444" : "#22c55e" }}>{b ? "●" : "○"}</span>;
  const months = (data.series || []).slice(-24);
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${hot ? "#ef444488" : "#1e293b"}` }}>
      <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇹🇼 景氣燈號 · 台股過熱判斷")}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: L.color }}>{g.score}</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: L.color }}>{t(L.label)}</span>
        <span style={sub}>{ym(g.month)} · {g.redStreak > 0 ? t("連續 {n} 顆紅燈", { n: g.redStreak }) : t("非紅燈")}</span>
      </div>
      <div style={{ display: "flex", gap: 2, marginTop: 6 }} title={t("近 24 個月燈號")}>
        {months.map((m) => (
          <span key={m.month} title={t("{m} {s} 分", { m: m.month, s: m.score })} style={{ flex: 1, height: 10, borderRadius: 2, background: (NDC_LIGHT[m.light] || {}).color }} />
        ))}
      </div>
      <div style={{ ...sub, fontSize: 10, display: "flex", justifyContent: "space-between" }}>
        <span>{months[0] && ym(months[0].month)}</span><span>{months.length && ym(months[months.length - 1].month)}</span>
      </div>
      {o && (
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: "3px 8px", fontSize: 12, marginTop: 8, alignItems: "baseline" }}>
          {ok(o.maintHot)}
          <span style={{ color: "#cbd5e1" }}>{t("維持率長期過熱")}</span>
          <b style={{ ...mono, textAlign: "right" }}>{t("{a}/{b} 週", { a: o.maintWeeks, b: o.rule.need })}</b>
          <span />
          <span style={{ ...sub, gridColumn: "2 / -1" }}>{t("近 {w} 週有 {n} 週 ≥{p}% · 指數跌 10% 或維持率 <160% 歸零 · 目前 {cur}", { w: o.rule.window, n: o.rule.need, p: Math.round(o.rule.maintMin * 100), cur: o.maint ? (o.maint * 100).toFixed(0) + "%" : "—" })}</span>
          {ok(o.redStreak >= o.rule.redNeed)}
          <span style={{ color: "#cbd5e1" }}>{t("景氣連續紅燈")}</span>
          <b style={{ ...mono, textAlign: "right" }}>{t("{a}/{b} 顆", { a: o.redStreak, b: o.rule.redNeed })}</b>
        </div>
      )}
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: hot ? "#ef4444" : "#94a3b8" }}>
        → {hot ? t("台股過熱：兩個條件都成立，逐月減碼到 72.5%（新資金先留現金 → 短線 / 超限部位 → 獲利少的 ETF）")
          : o?.maintHot ? t("維持率過熱但景氣還沒連續紅燈：先不減碼")
          : g.redStreak >= 3 ? t("景氣連續紅燈但維持率沒有長期過熱：先不減碼（紅燈單獨用太早）")
          : t("未過熱")}
      </div>
    </div>
  );
}

// ── 美國信用壓力 (資料：public/data/credit.json，scripts/credit.js 每天早上更新；判斷在 lib/credit.js) ──
// 觸發條件 2 個以上 = 下跌擴散到信用市場 (2000 / 2008 型)；裂縫 = 最弱的環節，通常比主體早出事。
const CREDIT_ZONE = {
  calm:      { label: tk("信用平穩"), icon: "🟢", color: "#22c55e", action: tk("債市沒有壓力：股市的下跌還停在估值修正") },
  cracks:    { label: tk("局部裂縫"), icon: "🟡", color: "#fbbf24", action: tk("最弱的環節在惡化，主體還穩：盯高收益債利差 5% 與金融壓力指數轉正") },
  alert:     { label: tk("警戒"),     icon: "🟠", color: "#f97316", action: tk("1 個觸發條件亮了：美股買回只做第 1 批，再亮一個就暫停") },
  contagion: { label: tk("擴散"),     icon: "🔴", color: "#ef4444", action: tk("2 個以上觸發：下跌正擴散到信用市場，美股買回延後、台股第 1、2 批減量") },
};
const LEVEL_COLOR = { ok: "#22c55e", warn: "#fbbf24", alarm: "#ef4444" };

function CreditCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const z = CREDIT_ZONE[g.zone] || CREDIT_ZONE.calm;
  const sub = { fontSize: 11, color: "#64748b" };
  const m = g.metrics;
  const val = (x) => {
    if (x.key === "dash") return t("{n} 天", { n: x.value });
    if (x.drawdown) return `−${(x.value * 100).toFixed(1)}%`;
    if (x.key === "move") return x.value.toFixed(0);
    return x.value.toFixed(2) + x.unit;
  };
  const line = (x) => {
    if (x.key === "dash") return t("近 10 日大跌 {n} 天裡殖利率反而上升的天數 · ≥2 天觸發", { n: x.downDays });
    if (x.drawdown) return t("距 1 年高點 · 警戒 −{w}% / −{a}%", { w: x.warn * 100, a: x.alarm * 100 });
    const ch = x.ch3m == null ? "" : `${t("3 個月 {v}", { v: `${x.ch3m >= 0 ? "+" : ""}${x.ch3m.toFixed(x.key === "move" ? 0 : 2)}` })} · `;
    return `${ch}${x.trigger ? t("觸發") : t("警戒")} ${x.key === "stlfsi" ? "> " : "≥ "}${x.alarm}${x.unit}`;
  };
  const row = (x) => x && (
    <React.Fragment key={x.key}>
      <span style={{ color: LEVEL_COLOR[x.level] }}>●</span>
      <span style={{ color: "#cbd5e1" }}>{t(x.label)}</span>
      <b style={{ ...mono, color: x.level === "ok" ? "#e2e8f0" : LEVEL_COLOR[x.level], textAlign: "right" }}>{val(x)}</b>
      <span style={sub}>{line(x)}</span>
    </React.Fragment>
  );
  const triggers = ["hy", "ig", "stlfsi", "move", "dash"].map((k) => m[k]);
  const cracks = ["ccc", "bizd", "kre"].map((k) => m[k]);
  const hy = data.series?.hy || [];
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.zone !== "calm" ? z.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{t("🇺🇸 信用壓力 · 債市有沒有出事")}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{g.triggered}/5</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {t(z.label)}</span>
          </div>
        </div>
        {hy.length > 1 && (
          <div style={{ textAlign: "right" }}>
            <MarginSpark series={hy} />
            <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>{t("高收益債利差近 {n} 日", { n: hy.length })} · {md(g.date.replace(/-/g, ""))}</div>
          </div>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto auto auto 1fr", gap: "3px 8px", fontSize: 12, marginTop: 8, alignItems: "baseline" }}>
        <span style={{ ...sub, gridColumn: "1 / -1" }}>{t("觸發條件（2 個以上 = 擴散）")}</span>
        {triggers.map(row)}
        <span style={{ ...sub, gridColumn: "1 / -1", marginTop: 4 }}>{t("裂縫（最弱的環節，通常先出事）")}</span>
        {cracks.map(row)}
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {t(z.action)}</div>
    </div>
  );
}

// ── 券商資料狀態 (FEED_ALERTS 由 /portfolio.holdings.js 填入) ──
// stale = 這次抓取失敗，持股與現金停在 lastOk；missing = 失敗且沒有上一次的資料 (該券商不顯示)
function FeedAlerts({ alerts }) {
  if (!alerts || !alerts.length) return null;
  const when = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? iso : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  return (
    <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>
      {alerts.map((a) => (
        <div key={a.broker} title={a.error || ""} style={{ fontSize: 12, fontWeight: 600, color: a.status === "missing" ? "#ef4444" : "#fbbf24" }}>
          ⚠️ {a.broker} {a.status === "stale"
            ? t("抓取失敗，持股停在 {at}", { at: when(a.lastOk) })
            : t("抓取失敗，目前沒有這家的持股資料")}
          <span style={{ fontWeight: 400, color: "#94a3b8" }}> · {
            a.reason === "maintenance" ? t("券商系統維護中，結束後按「更新」就會恢復")
            : a.reason === "auth" ? (/schwab/i.test(a.broker) ? t("授權過期，跑 schwab_auth.py 重新授權") : t("登入失敗，要重新授權"))
            : String(a.error || t("原因不明")).slice(0, 120)
          }</span>
        </div>
      ))}
    </div>
  );
}

// 散戶情緒 + 市場指標卡片整排 (股票頁)
function SentimentPanel({ rows, book, margin, semis, cap, finra, credit, ndc }) {
  if ((!rows || !rows.length) && !margin?.gauge && !semis?.gauge) return null;
  rows = rows || [];
  return (
    <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: "12px 20px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10 }}>
        <span style={{ fontSize: 11, color: "#475569", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>{t("散戶情緒")}</span>
        <span style={{ fontSize: 11, color: "#475569" }}>{t("0 極度恐慌 – 100 極度貪婪 · 反指標 · 每天 07:15 更新，進入極端區才推播")}</span>
      </div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {rows.length > 0 && <SentimentCard mkt="TW" rows={rows} book={book} />}
        <MaintCard data={margin?.maint} />
        <NdcCard data={ndc} />
        {rows.length > 0 && <SentimentCard mkt="US" rows={rows} book={book} />}
        <FinraCard data={finra} />
        <CreditCard data={credit} />
      </div>
    </div>
  );
}
