// ── 散戶情緒面板 (資料：public/data/sentiment.json，由 scripts/sentiment.js 每天早上產生) ──
// 分數 0 極度恐慌 – 100 極度貪婪；分區與 lib/sentiment.js 的 ZONES 一致 (照 CNN：25 / 45 / 55 / 75)。
const SENT_ZONES = [
  { key: "extreme_fear",  max: 25,  label: "極度恐慌", icon: "😱", color: "#ef4444" },
  { key: "fear",          max: 45,  label: "恐慌",     icon: "😟", color: "#f97316" },
  { key: "neutral",       max: 55,  label: "中性",     icon: "😐", color: "#94a3b8" },
  { key: "greed",         max: 75,  label: "貪婪",     icon: "😏", color: "#84cc16" },
  { key: "extreme_greed", max: 101, label: "極度貪婪", icon: "🤑", color: "#22c55e" },
];
const sentZone = (x) =>
  x == null ? null : SENT_ZONES.find((z) => (z.key === "extreme_fear" ? x <= z.max : x < z.max));
// 散戶情緒是反指標 — 依目前看的帳給對應的讀法
const SENT_ACTION = {
  extreme_fear:  { long: "反指標偏多：長線可對觀察名單 🧺 分批承接", swing: "反指標偏多，但短線仍等右側訊號，別搶反彈", all: "反指標偏多：長線分批承接、短線等右側訊號" },
  extreme_greed: { long: "反指標偏空：長線暫停加碼",                  swing: "反指標偏空：收緊停損、別追高",               all: "反指標偏空：長線暫停加碼、短線收緊停損" },
};

function SentimentSpark({ values }) {
  const w = 140, h = 30;
  const pts = values.map((v, i) => [values.length > 1 ? (i / (values.length - 1)) * w : w / 2, h - (v / 100) * h]);
  const y = (v) => h - (v / 100) * h;
  return (
    <svg width={w} height={h} style={{ display: "block" }} aria-label="近 30 天情緒走勢">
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
  const name = mkt === "TW" ? "🇹🇼 台股" : "🇺🇸 美股";
  const retailSrc = "PTT Stock 版"; // 美股沒有散戶發言來源，只看數據
  if (!m) {
    return (
      <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: "1px solid #1e293b", color: "#475569", fontSize: 12 }}>
        {name} · 今天沒有資料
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
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color }}>{z.icon} {z.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <SentimentSpark values={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {spark.length} 天 · {latest.date}</div>
        </div>
      </div>
      {/* 0–100 刻度 */}
      <div style={{ position: "relative", height: 6, borderRadius: 3, margin: "8px 0 10px",
        background: "linear-gradient(90deg,#ef4444 0%,#f97316 30%,#94a3b8 50%,#84cc16 70%,#22c55e 100%)" }}>
        <div style={{ position: "absolute", left: `calc(${score}% - 2px)`, top: -3, width: 4, height: 12, borderRadius: 2, background: "#f1f5f9" }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        {mkt === "TW" && <span style={sub}>散戶怎麼說</span>}
        {mkt === "TW" && <span>
          {m.retail
            ? <><b style={{ ...mono, color: sentZone(m.retail.score).color }}>{m.retail.score}</b> <span style={sub}>{retailSrc} · {m.retail.posts} 篇{m.retail.pushes ? ` · 推 ${m.retail.pushes.up} / 噓 ${m.retail.pushes.down}` : ""}</span></>
            : <span style={{ color: "#475569" }}>— {{ ptt: "今天 PTT 抓取失敗", llm: "Claude 評分失敗" }[m.retailMissing] || "尚未啟用（需要 Claude 金鑰）"}</span>}
        </span>}
        <span style={sub}>市場怎麼做</span>
        <span>
          {m.market
            ? <><b style={{ ...mono, color: sentZone(m.market.score).color }}>{Math.round(m.market.score)}</b>{" "}
                <span style={sub}>
                  {m.market.parts.map((p) => (p.unit === "level"
                    ? `${p.label} ${p.value.toFixed(1)}${p.value >= 30 ? "（≥30 好買點）" : ""}`
                    : `${p.label} ${p.value >= 0 ? "+" : ""}${(p.value * 100).toFixed(1)}%`)).join(" · ")}
                </span></>
            : <span style={{ color: "#475569" }}>—</span>}
        </span>
      </div>
      {m.final.divergence && (
        <div style={{ marginTop: 8, fontSize: 11, color: "#fbbf24" }}>
          ⚠️ 背離：{m.final.divergence === "retail_hotter" ? "嘴上比數據樂觀 — 散戶喊多、資金在撤" : "嘴上比數據悲觀 — 散戶喊空、資金沒跑"}
        </div>
      )}
      {m.retail?.summary && <div style={{ marginTop: 8, fontSize: 12, color: "#cbd5e1", lineHeight: 1.5 }}>{m.retail.summary}</div>}
      {m.retail && (m.retail.bullish?.length > 0 || m.retail.bearish?.length > 0) && (
        <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: 4 }}>
          {(m.retail.bullish || []).map((t) => <span key={"b" + t} style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "#052e16", color: "#4ade80" }}>▲ {t}</span>)}
          {(m.retail.bearish || []).map((t) => <span key={"s" + t} style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "#450a0a", color: "#f87171" }}>▼ {t}</span>)}
        </div>
      )}
      {action && <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {action}</div>}
    </div>
  );
}

// ── 融資去槓桿 (資料：public/data/margin.json，scripts/margin.js 每天早上更新) ──
// 門檻來自 2014–2026 回測：4 週 ≤ −12% 第一批、8 週 ≤ −20% 第二批；融資暴增歷史上不是賣點。
const MARGIN_STAGE = {
  capitulation_full: { label: "全面去槓桿", icon: "🩸", color: "#ef4444", action: "歷史上最強的買點（8 週 ≤ −20%）：可加碼第二批" },
  capitulation:      { label: "斷頭潮",     icon: "🔻", color: "#f97316", action: "4 週 ≤ −12%：可以開始分批承接第一批（之後常還會再跌一段）" },
  deleveraging:      { label: "去槓桿中",   icon: "📉", color: "#fbbf24", action: "還不到買點：整理名單，不追殺" },
  leveraging:        { label: "槓桿快速增加", icon: "📈", color: "#22c55e", action: "散戶借錢加碼中 — 歷史上多半是多頭動能，不是賣出訊號" },
  normal:            { label: "正常",       icon: "·",  color: "#94a3b8", action: "融資沒有異常變化" },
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
    <svg width={w} height={h} style={{ display: "block" }} aria-label="近 60 個交易日融資餘額">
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
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇹🇼 融資去槓桿 · 4 週變化</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: st.color }}>{pctTxt(g.ch4w)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: st.color, whiteSpace: "nowrap" }}>{st.icon} {st.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {spark.length} 個交易日 · {md(g.date)}</div>
        </div>
      </div>
      {/* 0% → −12% 進度：滿了就是第一批買點 */}
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "#1e293b" }}>
          <div style={{ width: `${fill * 100}%`, height: "100%", borderRadius: 3, background: fill >= 1 ? "#f97316" : "#fbbf24" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>0%</span><span>−12% 第一批</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>融資餘額</span>
        <span><b style={mono}>{yi(g.value)} 億</b> <span style={sub}>距高點 {pctTxt(g.fromPeak)}（{md(g.peak.date)} {yi(g.peak.value)} 億）</span></span>
        <span style={sub}>離第一批</span>
        <span>{g.toFirst > 0 ? <>還要再減 <b style={mono}>{yi(g.toFirst)} 億</b></> : <b style={{ color: "#f97316" }}>已達 −12%</b>}</span>
        {g.biggestDrop && <>
          <span style={sub}>最大單日</span>
          <span><b style={mono}>−{yi(-g.biggestDrop.amount)} 億</b> <span style={sub}>{md(g.biggestDrop.date)}（{pctTxt(g.biggestDrop.pct)}）</span></span>
        </>}
        <span style={sub}>8 週</span>
        <span style={sub}>{pctTxt(g.ch8w)}{g.toSecond != null && (g.toSecond > 0 ? ` · 離 −20% 第二批還要再減 ${yi(g.toSecond)} 億` : " · 已達 −20% 第二批")}</span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: st.color }}>→ {st.action}</div>
    </div>
  );
}

// ── 大盤融資維持率 (資料：margin.json 的 maint 欄位，scripts/margin.js 用 MI_MARGN + MI_INDEX 算) ──
// 作者的經驗區間 (未回測)：≤140 中長期低點、≥180 相對高點；130 是個別戶追繳線。
const MAINT_ZONE = {
  extreme: { label: "斷頭潮",       icon: "🩸", color: "#ef4444", action: "大盤平均已到追繳線：大量融資戶被斷頭，歷史上極少見的低點區" },
  low:     { label: "中長期低點區", icon: "🔻", color: "#f97316", action: "歷史上 130–140 是中長期低點：可以分批承接" },
  near:    { label: "接近低檔",     icon: "⚠️", color: "#fbbf24", action: "離 140 不遠：準備好子彈、整理名單，還不急著出手" },
  neutral: { label: "中性",         icon: "·",  color: "#94a3b8", action: "融資戶壓力不大" },
  high:    { label: "相對高點",     icon: "📈", color: "#22c55e", action: "≥180 融資戶獲利豐厚、槓桿偏高：相對高點，別追" },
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
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇹🇼 大盤融資維持率</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{p(g.ratio)}%</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {z.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {spark.length} 個交易日 · {md(g.date)}</div>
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
        <span style={sub}>5 日</span>
        <span style={mono}>{g.ch5d == null ? "—" : `${g.ch5d >= 0 ? "+" : ""}${p(g.ch5d)} 個百分點`}</span>
        <span style={sub}>{g.days >= 250 ? "一年" : `近 ${g.days} 日`}</span>
        <span><span style={sub}>高</span> <b style={mono}>{p(g.hi.ratio)}%</b> <span style={sub}>{md(g.hi.date)} · 低</span> <b style={mono}>{p(g.lo.ratio)}%</b> <span style={sub}>{md(g.lo.date)}</span></span>
        <span style={sub}>離 140</span>
        <span>{g.toLow < 0 ? <>融資股市值再跌 <b style={mono}>{pctTxt(g.toLow)}</b> <span style={sub}>（離 130 {pctTxt(g.toCall)}）</span></> : <b style={{ color: z.color }}>已在 140 以下</b>}</span>
        <span style={sub}>融資</span>
        <span style={sub}>市值 {yi(g.mvThousand)} 億 ÷ 金額 {yi(g.loanThousand)} 億 · 上市 · 區間為經驗值</span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {z.action}</div>
    </div>
  );
}

// ── 台股成交量 / 價量 / 漲跌家數 (資料：margin.json 的 market 欄位，scripts/margin.js 同一份 MI_INDEX) ──
// 價量是經驗值、沒有回測：對前 20 日均量 ≥1.3× 爆量、<1× 量縮；漲跌幅 <0.5% 不判斷。
const PV_STATE = {
  panic:     { label: "爆量下殺", icon: "🩸", color: "#ef4444", action: "恐慌賣壓湧出：常出現在急殺段後段，但要等跌停家數明顯減少才算賣壓出清" },
  quietDown: { label: "量縮下跌", icon: "📉", color: "#f97316", action: "量縮不一定是賣壓耗盡：跌停鎖死、沒人承接時量也會縮，搭配跌停家數一起看" },
  thrust:    { label: "價漲量增", icon: "💪", color: "#22c55e", action: "反彈有量、有資金承接：築底的必要條件之一，看上漲家數能不能連續多於下跌" },
  weakRally: { label: "價漲量縮", icon: "🫥", color: "#fbbf24", action: "反彈沒人追：空頭裡的無量反彈，是減碼的機會，不是買點" },
  neutral:   { label: "量價平穩", icon: "·",  color: "#94a3b8", action: "沒有明顯的價量訊號" },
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
    <svg width={w} height={h} style={{ display: "block" }} aria-label="近期每日成交值">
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
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇹🇼 成交量 · 價量</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{g.ratio.toFixed(2)}×</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {z.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <VolumeBars series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {spark.length} 個交易日 · {md(g.date)}</div>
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
          <span>漲 {b.up}（漲停 {b.limitUp}）</span><span>跌 {b.down}（跌停 {b.limitDown}）</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>成交值</span>
        <span><b style={mono}>{yiTxt(g.value)} 億</b> <span style={sub}>20 日均 {yiTxt(g.avg20)} 億 · 加權 {Math.round(g.close).toLocaleString()}（{pctTxt(g.chgPct)}）</span></span>
        <span style={sub}>跌停</span>
        <span><b style={mono}>{b.limitDown}</b> <span style={sub}>家 · 5 日平均 {Math.round(b.limitDown5)} 家（從幾百家降到幾十家才算交易恢復）</span></span>
        <span style={sub}>漲跌量</span>
        <span>{g.upDownVol == null ? "—" : <><b style={mono}>{g.upDownVol.toFixed(2)}</b> <span style={sub}>近 20 日上漲日均量 ÷ 下跌日均量（&lt;1 賣壓主導）</span></>}</span>
        <span style={sub}>廣度</span>
        <span><b style={mono}>{b.upDays10}/10</b> <span style={sub}>近 10 日上漲家數多於下跌的天數 · 上市股票</span></span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {z.action}</div>
    </div>
  );
}

// ── 正 2 融資 (資料：margin.json 的 lev 欄位，scripts/margin.js 同一支 API 順便抓) ──
// 門檻是啟發式、沒有回測：5 日 ≥ +10% 未爆彈、距高點 ≤ −10% 斷頭中、≤ −30% 槓桿洗清。
const LEV_STAGE = {
  flushed:   { label: "槓桿洗清",   icon: "🧹", color: "#22c55e", action: "正 2 融資已從高點減少 3 成以上：指數若不再破底，是比較安全的加碼點" },
  unwinding: { label: "斷頭中",     icon: "🔻", color: "#f97316", action: "正 2 融資開始被砍：賣壓正在出清，還沒洗乾淨前不急著全押" },
  piling:    { label: "逆勢加槓桿", icon: "💣", color: "#ef4444", action: "散戶融資買正 2 暴增：大盤再跌就是下一波斷頭賣壓，未爆彈" },
  normal:    { label: "正常",       icon: "·",  color: "#94a3b8", action: "正 2 融資沒有異常變化" },
};
const zhang = (v) => (v >= 1e4 ? `${(v / 1e4).toFixed(1)} 萬` : v.toLocaleString());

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
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇹🇼 正 2 融資 · 5 日變化</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: st.color }}>{pctTxt(g.ch5d)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: st.color, whiteSpace: "nowrap" }}>{st.icon} {st.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {spark.length} 個交易日 · {md(g.date)}</div>
        </div>
      </div>
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "#1e293b" }}>
          <div style={{ width: `${fill * 100}%`, height: "100%", borderRadius: 3, background: fill >= 1 ? "#22c55e" : "#f97316" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>距高點 {pctTxt(g.fromPeak)}</span><span>−30% 洗清</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>四檔合計</span>
        <span><b style={mono}>{zhang(g.total)} 張</b> <span style={sub}>高點 {md(g.peak.date)} {zhang(g.peak.total)} 張</span></span>
        {main.map((k) => (
          <React.Fragment key={k}>
            <span style={sub}>{k}</span>
            <span style={mono}>{zhang(g.units[k])} 張</span>
          </React.Fragment>
        ))}
        <span style={sub}>20 日</span>
        <span style={sub}>{pctTxt(g.ch20d)} · 門檻為經驗值，未經回測</span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: st.color }}>→ {st.action}</div>
    </div>
  );
}

// ── 散戶投降檢查表 (資料：public/data/capitulation.json，scripts/capitulation.js 每天早上更新) ──
// 核心三項兩項成立 = 投降；再加爆量長下影線且 3 日不破低 = 止跌確認。門檻為經驗值，未經回測。
const CAP_VERDICT = {
  confirmed:    { label: "投降 + 止跌確認", icon: "🏳️", color: "#22c55e", action: "賣壓出清且低點守住：可動用第二批子彈" },
  capitulation: { label: "投降中",         icon: "🏳️", color: "#84cc16", action: "核心訊號成立：可動用第一批子彈，等止跌確認再加碼" },
  watch:        { label: "接近投降",       icon: "⚠️", color: "#f59e0b", action: "一項成立：準備好子彈，還不急著出手" },
  none:         { label: "恐慌未投降",     icon: "⏳", color: "#94a3b8", action: "散戶還沒認輸：別搶反彈" },
};
const CANDLE_TXT = { none: "近 10 日沒有", pending: "已出現，等 3 日不破低", held: "已確認", broken: "出現過但被跌破" };

function CapCard({ data }) {
  if (!data?.items) return null;
  const v = CAP_VERDICT[data.verdict] || CAP_VERDICT.none;
  const sub = { fontSize: 11, color: "#64748b" };
  const fmt = (it) => {
    if (it.value == null) return "—";
    if (it.key === "sentiment") return `${Math.round(it.value)}（門檻 ≤${it.target}）`;
    if (it.key === "candle") return CANDLE_TXT[it.value] || it.value;
    return `${pctTxt(it.value)}（門檻 ${pctTxt(it.target)}）`;
  };
  const t = data.candle?.today;
  const pts = (x) => Math.round(x).toLocaleString();
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${data.verdict !== "none" ? v.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇹🇼 散戶投降檢查表</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: v.color }}>{data.core}/3</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: v.color, whiteSpace: "nowrap" }}>{v.icon} {v.label}</span>
          </div>
        </div>
        <div style={{ ...sub, fontSize: 10, textAlign: "right" }}>加權 {md(data.index.date)}<br /><b style={{ ...mono, fontSize: 13, color: "#e2e8f0" }}>{pts(data.index.close)}</b></div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 8px", fontSize: 12, marginTop: 8 }}>
        {data.items.map((it) => (
          <React.Fragment key={it.key}>
            <span>{it.ok ? "✅" : it.core ? "❌" : "▫️"}</span>
            <span><span style={{ color: it.core ? "#e2e8f0" : "#94a3b8" }}>{it.label}</span> <span style={{ ...sub, ...mono }}>{fmt(it)}</span></span>
          </React.Fragment>
        ))}
      </div>
      {t && <div style={{ ...sub, marginTop: 4 }}>今日 K 線：量 {t.volRatio != null ? t.volRatio.toFixed(2) + "×" : "—"}（≥1.5×）· 收在當日區間 {t.closePos != null ? Math.round(t.closePos * 100) + "%" : "—"}（≥60%）</div>}
      {data.callLines?.length > 0 && <div style={{ marginTop: 8 }}>
        <div style={{ ...sub, marginBottom: 2 }}>正 2 融資追繳線（融資 6 成、維持率 130%，指數 ≈ 正 2 跌幅 ÷ 2）</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "2px 10px", fontSize: 12 }}>
          {data.callLines.map((l) => (
            <React.Fragment key={l.key}>
              <span style={sub}>{l.label}</span>
              <span style={{ ...sub, ...mono }}>成本 {l.cost.toFixed(2)}</span>
              <b style={{ ...mono, textAlign: "right", color: l.index ? "#f97316" : "#64748b" }}>{l.index ? pts(l.index) : "已破線"}</b>
            </React.Fragment>
          ))}
        </div>
      </div>}
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: v.color }}>→ {v.action}</div>
    </div>
  );
}

// ── 半導體抄底 (資料：public/data/semis.json，scripts/semis.js 每天早上更新) ──
// SOXX 2012–2026 谷底：跌幅 −25%~−46%、150 日線乖離 −18%~−28%；10–15% 回檔一年好幾次不算。
const SEMI_STAGE = {
  confirmed:  { label: "止跌確認",   icon: "✅", color: "#22c55e", action: "第 3 批：底部確認，買完剩下的部位；之後把 ETF 換成週線轉強的龍頭" },
  tranche2:   { label: "第 2 批買點", icon: "🩸", color: "#ef4444", action: "跟過去深跌谷底一樣深：可以買第 2 批" },
  tranche1:   { label: "第 1 批買點", icon: "🔻", color: "#f97316", action: "到了歷史谷底區的入口：可以先買 1/3（之後常還會再跌一段）" },
  bear:       { label: "空頭",       icon: "📉", color: "#fbbf24", action: "跌幅夠了但乖離還不夠深：還沒恐慌，資金先放 BOXX 等" },
  correction: { label: "回檔",       icon: "↘️", color: "#94a3b8", action: "10–20% 回檔一年好幾次，不是循環底部" },
  normal:     { label: "正常",       icon: "·",  color: "#94a3b8", action: "距高點不到 10%" },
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
  const row = (name, t) => (
    <>
      <span style={sub}>{name}</span>
      <span>{t.hit
        ? <b style={{ color: st.color }}>已觸發 {md(t.hit.date)}（{t.hit.close.toFixed(0)}）</b>
        : <><b style={mono}>{t.price.toFixed(0)}</b> <span style={sub}>還差 {pctTxt(t.gap)}</span></>}
      </span>
    </>
  );
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.stage.startsWith("tranche") || g.stage === "confirmed" ? st.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇺🇸 半導體抄底 · {data.symbol} 距高點</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: st.color }}>{pctTxt(g.drawdown)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: st.color, whiteSpace: "nowrap" }}>{st.icon} {st.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <MarginSpark series={spark} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {spark.length} 個交易日 · {md(g.date)}</div>
        </div>
      </div>
      {/* 150 日線乖離 0% → −18% 進度：滿了就是第 1 批 */}
      <div style={{ margin: "8px 0 4px" }}>
        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "#1e293b" }}>
          <div style={{ width: `${fill * 100}%`, height: "100%", borderRadius: 3, background: fill >= 1 ? "#f97316" : "#fbbf24" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", ...sub, fontSize: 10, marginTop: 2 }}>
          <span>150 日線乖離 {pctTxt(g.dev150)}</span><span>−18% 第 1 批</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12 }}>
        <span style={sub}>收盤</span>
        <span><b style={mono}>{g.close.toFixed(2)}</b> <span style={sub}>高點 {md(g.peak.date)} {g.peak.close.toFixed(0)} · 150 日線 {g.ma150.toFixed(0)}</span></span>
        {row("第 1 批", g.tranches[0])}
        {row("第 2 批", g.tranches[1])}
        <span style={sub}>第 3 批</span>
        <span style={{ display: "flex", flexWrap: "wrap", gap: "0 8px" }}>
          {g.tranches[2].hit
            ? <b style={{ color: "#22c55e" }}>已確認 {md(g.tranches[2].hit.date)}</b>
            : <>{chk(c.aboveMa20, "站上 MA20")}{chk(c.ma20Rising, "MA20 翻揚")}{chk(c.lowAged, `低點已過 ${g.low60.daysAgo}/10 天`)}</>}
        </span>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: st.color }}>→ {st.action}</div>
    </div>
  );
}

// ── 美股融資年增率 (資料：public/data/finra.json，scripts/finra.js 抓 FINRA 月資料，約晚 3–4 週) ──
// 1997–2026：≥ +40% 集中在 2000 / 2007 / 2021 頭部；從高點回落 20 個百分點 = 退潮；≤ −30% 大底附近。啟發式。
const FINRA_ZONE = {
  hot:          { label: "槓桿過熱",   icon: "🔥", color: "#ef4444", action: "融資年增 ≥ 40%：2000 / 2007 / 2021 頭部附近的水準，別加槓桿" },
  rollover:     { label: "過熱後退潮", icon: "↘️", color: "#f97316", action: "年增率從 40% 以上高點回落：歷史上頭部之後常見，降低曝險" },
  deleveraging: { label: "去槓桿中",   icon: "📉", color: "#fbbf24", action: "融資年減 15% 以上：賣壓還在出清，還不是大底" },
  flush:        { label: "深度去槓桿", icon: "🩸", color: "#22c55e", action: "融資年減 ≥ 30%：2002 / 2009 / 2022 大底附近的水準，可開始分批" },
  normal:       { label: "正常",       icon: "·",  color: "#94a3b8", action: "槓桿沒有極端變化" },
};

function FinraYoyBars({ series }) {
  // 年增率長條：0 軸置中，±60% 滿格；標 +40% / −30% 兩條線
  const w = 140, h = 34, mid = h / 2, k = (h / 2 - 1) / 0.6;
  const bw = w / series.length;
  const y = (v) => mid - Math.max(-0.6, Math.min(0.6, v)) * k;
  return (
    <svg width={w} height={h} style={{ display: "block" }} aria-label="近 24 個月融資年增率">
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
  const tril = (m) => `$${(m / 1e6).toFixed(2)} 兆`; // 百萬美元 → 兆
  const ym = (m) => m.replace("-", "/");
  return (
    <div style={{ flex: "1 1 320px", padding: 14, borderRadius: 10, background: "#0f172a", border: `1px solid ${g.zone !== "normal" ? z.color + "88" : "#1e293b"}` }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇺🇸 美股融資 · 年增率</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{pctTxt(g.yoy)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {z.label}</span>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <FinraYoyBars series={g.yoySeries} />
          <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>近 {g.yoySeries.length} 個月 · {ym(g.month)} 月底</div>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12, marginTop: 8 }}>
        <span style={sub}>融資借款</span>
        <span><b style={mono}>{tril(g.debit)}</b> <span style={sub}>距高點 {pctTxt(g.fromPeak)}（{ym(g.peak.month)} {tril(g.peak.debit)}）</span></span>
        <span style={sub}>年增高點</span>
        <span><b style={mono}>{pctTxt(g.peakYoy.yoy)}</b> <span style={sub}>{ym(g.peakYoy.month)} · 已回落 {((g.peakYoy.yoy - g.yoy) * 100).toFixed(1)} 個百分點</span></span>
        {g.netCredit != null && <>
          <span style={sub}>淨信用</span>
          <span style={sub}><span style={mono}>{tril(g.netCredit)}</span>（閒置現金 − 融資，越負槓桿越高）</span>
        </>}
        {g.buyback && <>
          <span style={sub}>美股買回</span>
          <span><b style={{ color: g.buyback.step === "positive" ? "#fbbf24" : "#22c55e" }}>{g.buyback.label}</b> <span style={sub}>{g.buyback.action.split("：")[0]}</span></span>
        </>}
        <span style={sub}>資料</span>
        <span style={sub}>FINRA 月資料，晚 3–4 週 · 只看大環境，不抓買賣點</span>
      </div>
      {data.history?.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ ...sub, cursor: "pointer" }}>歷次股災的年增率低點</summary>
          <div style={{ display: "grid", gridTemplateColumns: "auto auto auto 1fr", gap: "2px 10px", fontSize: 11, marginTop: 4 }}>
            <span style={sub}>事件</span><span style={sub}>前高</span><span style={sub}>低點</span><span style={sub}>對 S&P 底部</span>
            {data.history.map((r) => (
              <React.Fragment key={r.event}>
                <span style={{ color: "#cbd5e1" }}>{r.event}</span>
                <span style={mono}>{pctTxt(r.peakYoy)}</span>
                <b style={{ ...mono, color: r.trough <= -0.3 ? "#22c55e" : "#94a3b8" }}>{pctTxt(r.trough)}</b>
                <span style={sub}>{ym(r.month)} · {r.lag === 0 ? "同月" : r.lag < 0 ? `早 ${-r.lag} 個月` : `晚 ${r.lag} 個月`}</span>
              </React.Fragment>
            ))}
          </div>
          <div style={{ ...sub, fontSize: 10, marginTop: 4 }}>≤ −30% 只出現在大空頭；修正型只到 −11%~−17%。低點時間點不準，當確認條件用。</div>
        </details>
      )}
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {z.action}</div>
    </div>
  );
}

// ── 景氣燈號 + 台股過熱 (資料：public/data/ndc.json，scripts/ndc.js 每天早上更新；判斷在 lib/ndc.js、lib/regime.js) ──
// 台股過熱 = 維持率近 26 週有 13 週 ≥180% 且 景氣連續紅燈 ≥3 顆。單看紅燈太早：2021、2026 都是亮了之後又漲 10 個月才見頂。
const NDC_LIGHT = {
  blue: { label: "藍燈", color: "#3b82f6" }, yellowBlue: { label: "黃藍燈", color: "#22d3ee" }, green: { label: "綠燈", color: "#22c55e" },
  yellowRed: { label: "黃紅燈", color: "#f59e0b" }, red: { label: "紅燈", color: "#ef4444" },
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
      <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇹🇼 景氣燈號 · 台股過熱判斷</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: L.color }}>{g.score}</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: L.color }}>{L.label}</span>
        <span style={sub}>{ym(g.month)} · {g.redStreak > 0 ? `連續 ${g.redStreak} 顆紅燈` : "非紅燈"}</span>
      </div>
      <div style={{ display: "flex", gap: 2, marginTop: 6 }} title="近 24 個月燈號">
        {months.map((m) => (
          <span key={m.month} title={`${m.month} ${m.score} 分`} style={{ flex: 1, height: 10, borderRadius: 2, background: (NDC_LIGHT[m.light] || {}).color }} />
        ))}
      </div>
      <div style={{ ...sub, fontSize: 10, display: "flex", justifyContent: "space-between" }}>
        <span>{months[0] && ym(months[0].month)}</span><span>{months.length && ym(months[months.length - 1].month)}</span>
      </div>
      {o && (
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: "3px 8px", fontSize: 12, marginTop: 8, alignItems: "baseline" }}>
          {ok(o.maintHot)}
          <span style={{ color: "#cbd5e1" }}>維持率長期過熱</span>
          <b style={{ ...mono, textAlign: "right" }}>{o.maintWeeks}/{o.rule.need} 週</b>
          <span />
          <span style={{ ...sub, gridColumn: "2 / -1" }}>近 {o.rule.window} 週有 {o.rule.need} 週 ≥{Math.round(o.rule.maintMin * 100)}% · 指數跌 10% 或維持率 &lt;160% 歸零 · 目前 {o.maint ? (o.maint * 100).toFixed(0) + "%" : "—"}</span>
          {ok(o.redStreak >= o.rule.redNeed)}
          <span style={{ color: "#cbd5e1" }}>景氣連續紅燈</span>
          <b style={{ ...mono, textAlign: "right" }}>{o.redStreak}/{o.rule.redNeed} 顆</b>
        </div>
      )}
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: hot ? "#ef4444" : "#94a3b8" }}>
        → {hot ? "台股過熱：兩個條件都成立，逐月減碼到 72.5%（新資金先留現金 → 短線 / 超限部位 → 獲利少的 ETF）"
          : o?.maintHot ? "維持率過熱但景氣還沒連續紅燈：先不減碼"
          : g.redStreak >= 3 ? "景氣連續紅燈但維持率沒有長期過熱：先不減碼（紅燈單獨用太早）"
          : "未過熱"}
      </div>
    </div>
  );
}

// ── 美國信用壓力 (資料：public/data/credit.json，scripts/credit.js 每天早上更新；判斷在 lib/credit.js) ──
// 觸發條件 2 個以上 = 下跌擴散到信用市場 (2000 / 2008 型)；裂縫 = 最弱的環節，通常比主體早出事。
const CREDIT_ZONE = {
  calm:      { label: "信用平穩", icon: "🟢", color: "#22c55e", action: "債市沒有壓力：股市的下跌還停在估值修正" },
  cracks:    { label: "局部裂縫", icon: "🟡", color: "#fbbf24", action: "最弱的環節在惡化，主體還穩：盯高收益債利差 5% 與金融壓力指數轉正" },
  alert:     { label: "警戒",     icon: "🟠", color: "#f97316", action: "1 個觸發條件亮了：美股買回只做第 1 批，再亮一個就暫停" },
  contagion: { label: "擴散",     icon: "🔴", color: "#ef4444", action: "2 個以上觸發：下跌正擴散到信用市場，美股買回延後、台股第 1、2 批減量" },
};
const LEVEL_COLOR = { ok: "#22c55e", warn: "#fbbf24", alarm: "#ef4444" };

function CreditCard({ data }) {
  const g = data?.gauge;
  if (!g) return null;
  const z = CREDIT_ZONE[g.zone] || CREDIT_ZONE.calm;
  const sub = { fontSize: 11, color: "#64748b" };
  const m = g.metrics;
  const val = (x) => {
    if (x.key === "dash") return `${x.value} 天`;
    if (x.drawdown) return `−${(x.value * 100).toFixed(1)}%`;
    if (x.key === "move") return x.value.toFixed(0);
    return x.value.toFixed(2) + x.unit;
  };
  const line = (x) => {
    if (x.key === "dash") return `近 10 日大跌 ${x.downDays} 天裡殖利率反而上升的天數 · ≥2 天觸發`;
    if (x.drawdown) return `距 1 年高點 · 警戒 −${x.warn * 100}% / −${x.alarm * 100}%`;
    const ch = x.ch3m == null ? "" : `3 個月 ${x.ch3m >= 0 ? "+" : ""}${x.ch3m.toFixed(x.key === "move" ? 0 : 2)} · `;
    return `${ch}${x.trigger ? "觸發" : "警戒"} ${x.key === "stlfsi" ? "> " : "≥ "}${x.alarm}${x.unit}`;
  };
  const row = (x) => x && (
    <React.Fragment key={x.key}>
      <span style={{ color: LEVEL_COLOR[x.level] }}>●</span>
      <span style={{ color: "#cbd5e1" }}>{x.label}</span>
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
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>🇺🇸 信用壓力 · 債市有沒有出事</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ ...mono, fontSize: 28, fontWeight: 700, color: z.color }}>{g.triggered}/5</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: z.color, whiteSpace: "nowrap" }}>{z.icon} {z.label}</span>
          </div>
        </div>
        {hy.length > 1 && (
          <div style={{ textAlign: "right" }}>
            <MarginSpark series={hy} />
            <div style={{ ...sub, fontSize: 10, marginTop: 2 }}>高收益債利差近 {hy.length} 日 · {md(g.date.replace(/-/g, ""))}</div>
          </div>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "auto auto auto 1fr", gap: "3px 8px", fontSize: 12, marginTop: 8, alignItems: "baseline" }}>
        <span style={{ ...sub, gridColumn: "1 / -1" }}>觸發條件（2 個以上 = 擴散）</span>
        {triggers.map(row)}
        <span style={{ ...sub, gridColumn: "1 / -1", marginTop: 4 }}>裂縫（最弱的環節，通常先出事）</span>
        {cracks.map(row)}
      </div>
      <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: z.color }}>→ {z.action}</div>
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
            ? `抓取失敗，持股停在 ${when(a.lastOk)}`
            : "抓取失敗，目前沒有這家的持股資料"}
          {/schwab/i.test(a.broker) && <span style={{ fontWeight: 400, color: "#94a3b8" }}> · 通常是授權過期，跑 schwab_auth.py 重新授權</span>}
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
        <span style={{ fontSize: 11, color: "#475569", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>散戶情緒</span>
        <span style={{ fontSize: 11, color: "#475569" }}>0 極度恐慌 – 100 極度貪婪 · 反指標 · 每天 07:15 更新，進入極端區才推播</span>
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
