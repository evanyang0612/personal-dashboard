// ── Triple MA bearish signal detector ────────────────────────────────────────
// Returns: "BEARISH" | "TURNING" | "WEAKENING" | "BULLISH" | "OK" | null
function getMASignal(price, ma5, ma20, ma60, ma20prev) {
  if (price == null || ma5 == null || ma20 == null) return null;
  if (ma5 >= ma20) {
    if (ma60 != null && ma20 > ma60) return "BULLISH"; // MA5 > MA20 > MA60
    return "OK";
  }
  // MA5 < MA20 from here
  if (ma60 != null && ma20 < ma60) return "BEARISH";        // 空頭排列 MA5<MA20<MA60
  if (ma20prev != null && ma20 <= ma20prev * 1.001) return "TURNING"; // MA20走平/下彎
  return "WEAKENING";                                        // MA5跌破MA20，MA20仍升
}

// ── 季線 (MA60) status — 站穩 / 剛站回 / 站不回 / 攻防 / 跌破 ──────────────────
// Combines live price-vs-MA60 deviation with the server's reclaim history so we
// can tell a real reclaim (站回) apart from a rejected rebound (站不回去).
function getMA60Status(price, ma60, reclaim) {
  if (price == null || ma60 == null) return null;
  const dev = (price - ma60) / ma60;
  if (dev >= 0) {
    // Above the line. If it only just climbed back, flag it as 剛站回 (unconfirmed).
    return reclaim === "reclaimed"
      ? { icon: "🔵", label: tk("剛站回"), color: "#38bdf8", bg: "#082f49", border: "#0c4a6e" }
      : { icon: "🟢", label: tk("站穩季線"), color: "#4ade80", bg: "#052e16", border: "#14532d" };
  }
  // Below the line. A rejected rebound (站不回去) is the key right-side exit signal.
  if (reclaim === "failed")
    return { icon: "🔴", label: tk("站不回"), color: "#ef4444", bg: "#450a0a", border: "#7f1d1d" };
  const d = Math.abs(dev);
  if (d <= 0.05) return { icon: "🟠", label: tk("季線攻防"), color: "#f97316", bg: "#431407", border: "#7c2d12" };
  if (d <= 0.10) return { icon: "🔴", label: tk("跌破待確認"), color: "#ef4444", bg: "#450a0a", border: "#7f1d1d" };
  return { icon: "⚫", label: tk("明顯轉弱"), color: "#cbd5e1", bg: "#1e293b", border: "#334155" };
}

const MA_SIGNAL_META = {
  BEARISH:  { color: "#ef4444", bg: "#450a0a", border: "#7f1d1d", icon: "🔴", label: tk("空頭排列"),  desc: tk("MA5 < MA20 < MA60 — 主跌段可能開始") },
  TURNING:  { color: "#f97316", bg: "#431407", border: "#7c2d12", icon: "🟠", label: tk("MA20走平/下彎"), desc: tk("MA5跌破MA20 且 MA20走平或下彎 — 波段轉空風險") },
  WEAKENING:{ color: "#eab308", bg: "#422006", border: "#78350f", icon: "🟡", label: tk("短線轉弱"),  desc: tk("MA5跌破MA20 — 短線動能下降，觀察MA20方向") },
  BULLISH:  { color: "#4ade80", bg: "#052e16", border: "#14532d", icon: "🟢", label: tk("多頭排列"),  desc: tk("MA5 > MA20 > MA60 — 健康上漲趨勢") },
  OK:       { color: "#94a3b8", bg: "#1e293b", border: "#334155", icon: "⚪", label: tk("正常"),     desc: tk("MA5 > MA20（MA60資料不足）") },
};

// ── HH/HL 波段結構 (price structure) ─────────────────────────────────────────
// 結構是「事實」，MA 只是「濾鏡」。這裡把 server 算好的 swing 結構翻成一個標籤：
//   上升結構 = HH + HL（創新高 + 回檔低點抬高）→ 趨勢還在
//   下降結構 = LH + LL（高點下移 + 低點破底）
//   盤整/轉折 = 高低點方向不一致
//   HL跌破  = 現價跌破最近一個確認的波段低點 → 結構破壞（右側出場的核心訊號）
// 出場看的是「HL 破壞」，不是「跌破 MA」。
//
// 「HL跌破是警報，不是判決書」— 用三重過濾（收盤/時間/結構）把跌破分級：
//   confirmed 真破（連續收盤跌破 + 未再創高）→ 出場
//   warning   待確認（單日刺破 / 天數不足）→ 收緊、禁加碼，但先別砍
//   reclaimed 假跌破（破了又站回）→ 洗盤，結構視為仍在
function getStructStatus(structure) {
  if (!structure || structure.state === "unknown") return null;
  const bs = structure.breakStatus;
  if (bs === "confirmed")
    return { key: "BROKE", icon: "⚠️", label: t("HL跌破(確認)"), color: "#ef4444", bg: "#450a0a", border: "#7f1d1d",
             desc: t("連續收盤跌破最近波段低點且未再創高 — 上升結構破壞，右側出場訊號") };
  if (bs === "warning")
    return { key: "WARN", icon: "🟠", label: t("HL跌破待確認"), color: "#f97316", bg: "#431407", border: "#7c2d12",
             desc: t("收盤剛跌破波段低點但尚未確認（天數不足/仍可能站回）— 警報，非判決書，收緊觀察別急砍") };
  if (bs === "reclaimed")
    return { key: "FAKE", icon: "🔵", label: t("假跌破(已站回)"), color: "#38bdf8", bg: "#082f49", border: "#0c4a6e",
             desc: t("曾跌破波段低點但已站回 — 典型洗盤/流動性掃單，結構視為仍在") };
  if (structure.state === "up")
    return { key: "UP", icon: "📈", label: t("上升結構"), color: "#4ade80", bg: "#052e16", border: "#14532d",
             desc: t("HH + HL：高點創新高、回檔低點抬高 — 趨勢健康") };
  if (structure.state === "down")
    return { key: "DOWN", icon: "📉", label: t("下降結構"), color: "#f87171", bg: "#450a0a", border: "#7f1d1d",
             desc: t("LH + LL：高點下移、低點破底 — 下降趨勢") };
  return { key: "RANGE", icon: "↔️", label: t("盤整/轉折"), color: "#fbbf24", bg: "#2a1d05", border: "#5c3d0a",
           desc: t("高低點方向不一致 — 區間震盪或趨勢轉折中") };
}

// ── Weinstein 四階段 (30週均線) ──────────────────────────────────────────────
// 週線視角，補日線 MA 看不到的長期循環。哲學同上：階段是趨勢事實，30週線斜率是濾鏡。
//   Stage 1 築底 / Stage 2 上漲 / Stage 3 築頂 / Stage 4 下跌
// 與日線的結構欄互補：30週線會落後，日線 HL 跌破常先亮 → 兩欄一起看才完整。
const WEINSTEIN_STAGE_META = {
  1: { icon: "🟡", color: "#eab308", bg: "#422006", border: "#78350f", name: tk("築底"),
       desc: tk("Stage 1 築底：30週均線由跌轉平、價在均線附近震盪 — 觀察等突破，不急買") },
  2: { icon: "🟢", color: "#4ade80", bg: "#052e16", border: "#14532d", name: tk("上漲"),
       desc: tk("Stage 2 上漲：價站上『向上』的30週均線 — 最值得持有的階段") },
  3: { icon: "🟠", color: "#f97316", bg: "#431407", border: "#7c2d12", name: tk("築頂"),
       desc: tk("Stage 3 築頂：30週均線由升轉平、高檔震盪 — 保護獲利、停止加碼") },
  4: { icon: "🔴", color: "#ef4444", bg: "#450a0a", border: "#7f1d1d", name: tk("下跌"),
       desc: tk("Stage 4 下跌：價跌破『向下』的30週均線 — 退出、不抄底") },
};
const PLATFORM_LABEL = { breakout: tk("突破平台上緣"), breakdown: tk("跌破平台下緣"), inside: tk("平台整理中") };

function getWeinsteinStatus(w) {
  if (!w || !w.stage) return null;
  const isRetest = w.stage === 2 && w.stageSub === "回測";
  // 回測均線 = 仍站上均線但從高點大跌回來 → 用橘色警示，不用 Stage 2 的綠
  const meta = isRetest
    ? { ...WEINSTEIN_STAGE_META[2], icon: "🟠", color: "#f59e0b", bg: "#431407", border: "#7c2d12" }
    : WEINSTEIN_STAGE_META[w.stage];
  const isSubCode = w.stage === 2 && /^2/.test(w.stageSub || ""); // 2A/2/2B (不含「回測」)
  const stageLabel = isSubCode ? "Stage " + w.stageSub : "Stage " + w.stage;
  const subName = w.stage === 2
    ? (w.stageSub === "2A" ? t("初升") : w.stageSub === "2B" ? t("後期") : isRetest ? t("回測均線") : t("上漲"))
    : w.stage === 3
      ? (w.weakening ? t("轉弱") : t("築頂"))
      : t(WEINSTEIN_STAGE_META[w.stage].name);
  const dirIcon = w.maDir === "rising" ? "▲" : w.maDir === "falling" ? "▼" : "→";
  const dirName = w.maDir === "rising" ? t("向上") : w.maDir === "falling" ? t("下彎") : t("走平");
  const overExtended = w.dev != null && w.dev > 0.40; // 乖離30週線逾40% → 血汗高風險
  const platform = w.platform && w.platform.active ? w.platform : null;
  const intro = w.weakening
    ? t("Stage 3 轉弱：價跌破仍在上升的30週均線逾3% — 首個派發/轉弱警報（配合日線 HL 結構欄一起看）")
    : isRetest
      ? t("Stage 2 回測均線：仍站上上升的30週均線，但已從近1年高點大幅回落、跌回均線附近 — 關鍵測試位（守住=深回檔可續，跌破3%=轉 Stage 3）")
      : t(WEINSTEIN_STAGE_META[w.stage].desc);
  const devTxt = (w.dev >= 0 ? "+" : "") + fmt(w.dev * 100, 0);
  let desc = intro + "\n· "
    + (w.above ? t("30週均線{dir}，現價站上均線 {dev}%", { dir: dirName, dev: devTxt })
               : t("30週均線{dir}，現價跌破均線 {dev}%", { dir: dirName, dev: devTxt }))
    + (w.drawdown != null ? t("，從近1年高點回落 {pct}%", { pct: fmt(w.drawdown * 100, 0) }) : "")
    + "\n· " + t("推進段內約 {n} 個 Base", { n: w.baseCount });
  if (w.weakening) desc += "\n· " + t("價收在均線下 = 轉弱（看結構欄 HL 是否跌破）");
  if (platform) desc += "\n· " + t("當前平台({w}週): {status}", { w: platform.weeks, status: t(PLATFORM_LABEL[platform.status]) });
  if (overExtended) desc += "\n" + t("⚠️ 乖離30週線逾40% — 極度延伸，追高風險高（回檔可能又急又深）");
  return { ...meta, stage: w.stage, stageLabel, subName, dirIcon, baseCount: w.baseCount,
           isRetest, drawdown: w.drawdown, overExtended, platform, pullback: w.pullback, desc };
}

// ── 週線 MACD(12,26,9) 動能訊號 — 金叉/死叉 + 零軸 + 柱狀動能 ─────────────────
function getMacdStatus(m) {
  if (!m) return null;
  const bull = m.hist >= 0;
  const expanding = Math.abs(m.hist) > Math.abs(m.histPrev); // 柱放大 = 動能增強
  const crossTxt = m.cross === "golden" ? t("金叉") : m.cross === "dead" ? t("死叉") : (bull ? t("多方") : t("空方"));
  const zeroTxt = m.aboveZero ? t("零軸上") : t("零軸下");
  let momTxt, icon, color;
  if (bull) {
    if (expanding) { momTxt = t("動能增強"); icon = "🟢"; color = "#4ade80"; }
    else { momTxt = t("動能轉弱"); icon = "🟡"; color = "#eab308"; }
  } else {
    if (expanding) { momTxt = t("跌勢增強"); icon = "🔴"; color = "#ef4444"; }
    else { momTxt = t("跌勢趨緩"); icon = "🟠"; color = "#f97316"; }
  }
  const label = [crossTxt, zeroTxt, momTxt].join("·");
  const desc = t("週線 MACD(12,26,9)　MACD {macd} / 訊號 {signal} / 柱 {hist}", {
      macd: (m.macd >= 0 ? "+" : "") + fmt(m.macd, 1),
      signal: fmt(m.signal, 1),
      hist: (m.hist >= 0 ? "+" : "") + fmt(m.hist, 1),
    })
    + "\n· " + (bull ? t("MACD 在訊號線上方（多方）") : t("MACD 在訊號線下方（空方）"))
    + (m.cross ? "\n· " + (m.cross === "golden" ? t("近期金叉（多方交叉）") : t("近期死叉（空方交叉）")) : "")
    + "\n· " + (m.aboveZero ? t("MACD > 0，零軸上方（中期多方格局）") : t("MACD < 0，零軸下方（中期空方格局）"))
    + "\n· " + (expanding ? t("柱狀放大 → 動能增強") : t("柱狀縮小 → 動能轉弱（留意背離/轉折）"));
  return { icon, color, label, desc };
}

function MacdBadge({ w }) {
  const ms = getMacdStatus(w && w.macd);
  if (!ms) return React.createElement("span", { style: { color: "#475569" } }, "—");
  return (
    <span title={ms.desc} style={{
      display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 6,
      background: "#0f172a", border: "1px solid #1e293b", color: ms.color, fontSize: 11, fontWeight: 600,
      whiteSpace: "nowrap",
    }}>
      {ms.icon} {ms.label}
    </span>
  );
}

// 復甦分數 (Recovery Score) — Weinstein Stage 1→2 轉強雷達 (0–100)。
// 對「已賣出、觀察回補」與跌深的觀察名單最有用：分數高＝跌深後正重新轉強。
function getRecoveryStatus(w) {
  const r = w?.recovery;
  if (!r) return null;
  const items = [
    [t("停止創低"), r.stoppedFalling, 20],
    [t("平台≥6週"), r.base, 20],
    [t("30週線走平"), r.maFlat, 20],
    [t("30週線轉上"), r.maUp, 10],
    [t("放量突破"), r.breakoutVol, 20],
    [t("中期動能轉正"), r.momentum, 10],
  ];
  const desc = t("復甦分數 {score}/100 — Weinstein Stage 1→2 轉強雷達", { score: r.score }) + "\n"
    + items.map(([n, ok, pt]) => (ok ? "✓" : "✗") + " " + n + " (+" + (ok ? pt : 0) + ")").join("\n")
    + "\n\n" + t("≥80 接近進場、準備資金 · 60–79 續等放量突破 · 40–59 已轉Stage2(基底過了)或半途 · <40 只是跌深、不碰");
  const color = r.score >= 80 ? "#4ade80" : r.score >= 60 ? "#a3e635" : r.score >= 40 ? "#f59e0b" : "#64748b";
  return { score: r.score, color, desc };
}

// 小元件：階段徽章 (回傳 cell 內容，caller 包 <td>)
function WeinsteinBadge({ w }) {
  const ws = getWeinsteinStatus(w);
  if (!ws) return React.createElement("span", { style: { color: "#475569" } }, "—");
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 2, lineHeight: 1.25 }} title={ws.desc}>
      <span style={{
        display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 6,
        background: ws.bg, border: "1px solid " + ws.border, color: ws.color, fontSize: 11, fontWeight: 700,
        width: "fit-content",
      }}>
        {ws.icon} {ws.stageLabel} {ws.subName}
      </span>
      <span style={{ fontSize: 10, color: "#94a3b8", ...mono }}>
        {ws.dirIcon}30W · Base≈{ws.baseCount}
        {ws.platform && ws.platform.status === "breakdown" ? " · " + t("⚠️跌破平台") : ""}
        {ws.overExtended ? " · " + t("⚠️乖離大") : ""}
      </span>
    </span>
  );
}

// 小元件：復甦分數
function RecoveryBadge({ w }) {
  const rs = getRecoveryStatus(w);
  if (!rs) return React.createElement("span", { style: { color: "#475569" } }, "—");
  // 復甦分數只對「跌深待轉強」的股票有意義。領漲中的健康 Stage 2 (站穩30週線 >15%)
  // 本來就在右上角，不需要復甦訊號 → 標「領漲中」而非給分。
  if (w.stage === 2 && w.above && w.dev != null && w.dev > 0.15) {
    return (
      <span title={t("Stage 2 領漲中：現價已站穩30週均線 +{dev}% — 屬領漲股，復甦分數不適用（那是給跌深打底股的雷達）", { dev: fmt(w.dev * 100, 0) })}
        style={{ color: "#4ade80", fontSize: 11, fontWeight: 600 }}>
        {t("領漲中")}
      </span>
    );
  }
  return (
    <span title={rs.desc} style={{
      display: "inline-flex", alignItems: "center", gap: 6, padding: "2px 8px", borderRadius: 6,
      background: "#0f172a", border: "1px solid #1e293b", ...mono, fontWeight: 700, fontSize: 12, color: rs.color,
    }}>
      {rs.score}
      <span style={{ display: "inline-block", width: 44, height: 5, borderRadius: 3, background: "#1e293b", position: "relative" }}>
        <span style={{ position: "absolute", left: 0, top: 0, height: 5, borderRadius: 3, width: rs.score + "%", background: rs.color }} />
      </span>
    </span>
  );
}

// ── 布林通道 Bollinger Bands (20,2σ) — 趨勢感知 + 量價確認的超買/超賣 + 收口/張口 ─
// 關鍵哲學：碰上軌 ≠ 賣、碰下軌 ≠ 買。布林要「看趨勢 + 看成交量」說話：
//   • 強勢多頭「貼著上軌驚驚漲」→ 碰上軌是強勢，不是超買（別砍在起漲點）
//   • 上升趨勢「回檔測下軌」→ 常是波段買點，不是超賣崩盤
//   • 空頭「沿下軌下滑」→ 接刀陷阱，不是超賣反彈
//   • 只有【盤整/無趨勢】時，碰上軌=超買、碰下軌=超賣的均值回歸才成立
// 成交量是布林突破的「油量」，用來分辨真突破/假突破 (沿用 getVolStatus 的 5/20 量比)：
//   • 貼上軌+多頭：帶量=真突破續抱；量縮/價漲量縮(PUVD)=誘多背離 → 翻警示
//   • 收口+量縮：蓄勢待發，等爆量往哪邊突破就選那邊
//   • 貼下軌+空頭+價跌放量(PDVU)：殺盤確認，更不能接刀
// 趨勢濾鏡沿用 maSignal(MA排列) + structure(HH/HL)，量能沿用 volStatus。
function getBollingerStatus(bb, maSignal, structure, volStatus) {
  if (!bb || bb.percentB == null) return null;
  const pb = bb.percentB;
  const structKey = structure?.key ?? (structure?.state === "up" ? "UP"
    : structure?.state === "down" ? "DOWN" : null);
  // 趨勢方向：MA 排列與 HH/HL 結構任一表態即採計
  const up   = maSignal === "BULLISH" || structKey === "UP";
  const down = maSignal === "BEARISH" || structKey === "DOWN" || structKey === "BROKE";
  const regime = up && !down ? "up" : down && !up ? "down" : "range";

  // 量能：沿用 getVolStatus 的 5日/20日均量比 (>1.15 放量、<0.9 量縮) 與旗標
  const surging   = volStatus ? volStatus.ratio >= 1.15 : null;
  const shrinking = volStatus ? volStatus.ratio < 0.9   : null;
  const vf = volStatus?.flag ?? null; // PUVD 價漲量縮 · PDVU 價跌放量 · PUVU 價漲量增 …

  // %B 分區
  const zone =
    pb >= 1.0  ? "upperBreak" :
    pb >= 0.8  ? "upper" :
    pb <= 0.0  ? "lowerBreak" :
    pb <= 0.2  ? "lower" : "mid";

  const C = {
    strong:  { color: "#4ade80", bg: "#052e16", border: "#14532d" }, // 強勢/買點 綠
    buy:     { color: "#38bdf8", bg: "#082f49", border: "#0c4a6e" }, // 回檔買點 藍
    over:    { color: "#f87171", bg: "#450a0a", border: "#7f1d1d" }, // 超買/超賣警示 紅
    warn:    { color: "#fbbf24", bg: "#2a1d05", border: "#5c3d0a" }, // 中性偏警示 黃
    knife:   { color: "#ef4444", bg: "#450a0a", border: "#7f1d1d" }, // 接刀 深紅
    neutral: { color: "#94a3b8", bg: "#0f172a", border: "#1e293b" }, // 通道中性 灰
  };

  let icon, label, tone, note;
  let volTag = null;      // 量價確認子標籤 (顯示在第二行)
  const atUpper = zone === "upper" || zone === "upperBreak";
  const atLower = zone === "lower" || zone === "lowerBreak";
  const brk = zone === "upperBreak" || zone === "lowerBreak";

  if (atUpper) {
    if (regime === "up") {
      // 多頭貼上軌：成交量決定「真突破續抱」還是「無量誘多背離」
      if (vf === "PUVD" || shrinking) {
        icon = "⚠️"; label = brk ? tk("破上軌·背離") : tk("貼上軌·量縮"); tone = "warn";
        note = t("貼/破上軌但量能未跟上（{why}）＝典型量價背離/誘多 — 漲勢仍在但買盤動能已竭，主力可能出貨，留意跌回中軌(MA20)。",
          { why: vf === "PUVD" ? t("價漲量縮") : t("5日均量低於20日均量") });
        volTag = tk("背離·無量 ✗");
      } else if (surging) {
        icon = "🚀"; label = brk ? tk("帶量破上軌") : tk("強勢貼上軌"); tone = "strong";
        note = t("帶量突破上軌＝有資金推動的真突破（主升段特徵），不是賣點，續抱。跌回中軌或出現量價背離才轉弱。");
        volTag = tk("帶量突破 ✓");
      } else {
        icon = "🚀"; label = brk ? tk("強勢破上軌") : tk("強勢貼上軌"); tone = "strong";
        note = t("多頭趨勢中貼上軌＝驚驚漲的強勢表現，不是賣點。量能未明顯放大，續觀察是否帶量延續。");
      }
    } else if (regime === "down") {
      icon = "🟠"; label = tk("反彈觸上軌"); tone = "warn";
      note = t("空頭趨勢中反彈到上軌＝逢高調節/減碼區，通常不是追買點。") + (shrinking ? t("且反彈無量，動能不足。") : "");
      if (shrinking) volTag = tk("反彈無量");
    } else {
      icon = "🔴"; label = tk("超買"); tone = "over";
      note = t("盤整區碰上軌＝統計上偏貴，短線有拉回壓力（均值回歸）。") + (surging ? t("但帶量，可能正在嘗試向上變盤突破，別急空。") : "");
      if (surging) volTag = tk("碰上軌帶量");
    }
  } else if (atLower) {
    if (regime === "up") {
      icon = "🟢"; label = tk("回檔測下軌"); tone = "buy";
      note = t("上升趨勢回檔到下軌＝常見的波段回檔買點，需站回中軌(MA20)確認。") + (shrinking ? t("回檔量縮＝良性洗盤，加分。") : surging ? t("但回檔帶量＝賣壓不小，等量縮止跌再進。") : "");
      if (shrinking) volTag = tk("回檔量縮 ✓"); else if (surging) volTag = tk("回檔放量 ⚠");
    } else if (regime === "down") {
      icon = "🔻"; label = tk("弱勢貼下軌"); tone = "knife";
      note = t("下降趨勢沿下軌下滑＝接刀陷阱，勿搶反彈，等結構修復。") + (vf === "PDVU" ? t("且價跌放量＝殺盤確認，更不能接。") : "");
      if (vf === "PDVU") volTag = tk("殺盤放量 ✗");
    } else {
      icon = "🟢"; label = tk("超賣"); tone = "buy";
      note = t("盤整區碰下軌＝統計上偏便宜，短線有反彈機會（均值回歸）。") + (vf === "PDVU" ? t("但價跌放量，先等賣壓竭盡。") : shrinking ? t("跌勢量縮＝賣壓趨緩，反彈機率增。") : "");
      if (vf === "PDVU") volTag = tk("殺盤放量 ⚠"); else if (shrinking) volTag = tk("跌勢量縮");
    }
  } else {
    icon = "○"; label = tk("通道中性"); tone = "neutral";
    note = t("現價在中軌附近，無明顯超買/超賣。");
  }

  // 收口/張口子標籤（收口時量能是關鍵預測指標）
  const sq = bb.squeeze;
  let sub = null, subDesc = "";
  if (sq && sq.state === "squeeze") {
    sub = shrinking ? tk("🤏 收口量縮·蓄勢") : tk("🤏 收口·待變盤");
    subDesc = t("帶寬壓到近半年低檔（波動極縮）＝變盤前兆。") + (shrinking
      ? t("且量縮到極致＝蓄勢待發，等哪一邊『爆量』就往哪邊突破。")
      : t("留意帶量突破的方向。"));
  } else if (sq && sq.state === "expansion") {
    sub = tk("↔️ 張口·波動大"); subDesc = t("帶寬擴到近半年高檔＝波動劇增，趨勢方向的力道正在釋放。");
  }

  const bwPct = bb.bandwidth != null ? fmt(bb.bandwidth * 100, 1) + "%" : "—";
  const volLine = volStatus
    ? t("量能 {vol}（5/20量比 {pct}%）", { vol: (volStatus.icon || "") + t(volStatus.label), pct: fmt(volStatus.ratio * 100, 0) })
    : t("量能 —");
  const desc =
    t("布林通道(20,2σ)　%B={pb}（{zone}）", {
      pb: fmt(pb, 2),
      zone: pb >= 1 ? t(">1 破上軌") : pb <= 0 ? t("<0 破下軌") : t("0~1 通道內"),
    }) + "\n"
    + t("上軌 {upper} / 中軌 {mid} / 下軌 {lower}", { upper: fmt(bb.upper, 2), mid: fmt(bb.mid, 2), lower: fmt(bb.lower, 2) }) + "\n"
    + t("帶寬 {bw}　趨勢濾鏡：{regime}", {
      bw: bwPct,
      regime: regime === "up" ? t("多頭") : regime === "down" ? t("空頭") : t("盤整/無趨勢"),
    }) + "\n"
    + volLine + "\n\n"
    + note + (sub ? "\n\n" + t("{sub}：{desc}", { sub: t(sub), desc: subDesc }) : "");

  return { ...C[tone], icon, label, sub, volTag, pctB: pb, regime, desc };
}

// 小元件：布林通道徽章 (兩行，同 WeinsteinBadge 風格)
function BollingerBadge({ bb, maSignal, structure, volStatus }) {
  const s = getBollingerStatus(bb, maSignal, structure, volStatus);
  if (!s) return React.createElement("span", { style: { color: "#475569" } }, "—");
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 2, lineHeight: 1.25 }} title={s.desc}>
      <span style={{
        display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 6,
        background: s.bg, border: "1px solid " + s.border, color: s.color, fontSize: 11, fontWeight: 700,
        width: "fit-content", whiteSpace: "nowrap",
      }}>
        {s.icon} {t(s.label)}
      </span>
      <span style={{ fontSize: 10, color: "#94a3b8", ...mono }}>
        %B {fmt(s.pctB, 2)}
        {s.volTag ? (
          <span style={{ color: /✓/.test(s.volTag) ? "#4ade80" : /✗/.test(s.volTag) ? "#f87171" : "#fbbf24", fontWeight: 700 }}>
            {" · " + t(s.volTag)}
          </span>
        ) : null}
        {s.sub ? " · " + t(s.sub) : ""}
      </span>
    </span>
  );
}

// ── 右側加碼訊號 (add-position) ────────────────────────────────────────────────
// 「避免只會出場、不會吃趨勢」。加碼是進攻訊號，與 danger(防守) 正交。
// 只在【上升結構仍在】+【好位置】才亮 🎯，其餘時候留白（低頻、機會驅動）：
//   🎯 回踩加碼點 = 上升結構 + 剛站回 MA20（回踩不破後站回）+ 不追高 + 量能不背離
//   🎯 洗盤後加碼 = 假跌破站回（結構未壞的洗盤結束）+ 量能不背離
//   ⏳ 趨勢佳·別追 = 上升結構但乖離過大 or 量能背離 → 好標的但不是好價位，等回檔
//   —  其餘（續抱不動 / 結構轉弱）→ 交給 建議動作 欄處理
function getAddSignal(structStatus, reclaim20, vsMA20, volStatus, maSignal, ma60Label) {
  if (!structStatus) return null;
  const healthy = structStatus.key === "UP" || structStatus.key === "FAKE";
  if (!healthy) return null; // 下降/跌破/待確認/盤整 → 不談加碼
  // 加碼還需要 MA 濾鏡配合。假跌破站回只是「結構沒壞」，不是無條件買點。
  if (maSignal === "BEARISH" || maSignal === "TURNING") return null;
  if (["站不回", "跌破待確認", "明顯轉弱"].includes(ma60Label)) return null;
  const extended = vsMA20 != null && vsMA20 > 0.15;           // 離 MA20 逾 15% = 追高
  const volBad = volStatus && (volStatus.flag === "PUVD" || volStatus.flag === "PDVU"); // 價漲量縮/價跌放量

  if (extended)
    return { key: "WAIT", icon: "⏳", label: t("趨勢佳·別追"), color: "#f59e0b",
             desc: t("上升結構但已離 MA20 逾 15% — 追高風險，等回踩 MA20 附近再加") };
  if (volBad)
    return { key: "WAIT", icon: "⏳", label: t("量能待確認"), color: "#f59e0b",
             desc: t("上升結構但量能背離（{vol}）— 先觀察，量能配合再加", { vol: t(volStatus.label) }) };
  if (structStatus.key === "FAKE")
    return { key: "ADD", icon: "🎯", label: t("洗盤後加碼"), color: "#4ade80",
             desc: t("假跌破站回、結構未壞 — 洗盤結束，是低風險右側加碼點") };
  if (reclaim20 === "reclaimed")
    return { key: "ADD", icon: "🎯", label: t("回踩加碼點"), color: "#4ade80",
             desc: t("上升結構 + 回踩後剛站回 MA20 — 教科書右側加碼位（停損設最近 HL 下方）") };
  return null; // 上升結構但只是續抱、非明確加碼位 → 留白
}

// ── 持有目的分類 (Core / Satellite / Trade) ──────────────────────────────────
// 同樣的均線訊號，對不同目的的部位代表不同動作：
//   Core      不可替代的長線複利資產 — 右側只決定加減碼，不決定清倉
//   Satellite 跟隨產業循環的趨勢部位 — 右側決定去留（汰弱留強）
//   Trade     純題材 / 短線交易部位   — 右側嚴格停損
// ── /api/history 單檔結果 → 前端 history[ticker] (loadIndicators 與觀察名單新增共用) ──
function toHist(d) {
  return {
    ma25: d.ma25,
    ma5: d.ma5 ?? null,
    ma20: d.ma20 ?? null,
    ma60: d.ma60 ?? null,
    ma20prev: d.ma20prev ?? null,
    volMA5: d.volMA5 ?? null,
    volMA20: d.volMA20 ?? null,
    latestVol: d.latestVol ?? null,
    prices5: d.prices ?? null,
    reclaim20: d.reclaim20 ?? null,
    reclaim60: d.reclaim60 ?? null,
    structure: d.structure ?? null,
    bollinger: d.bollinger ?? null,
    weinstein: d.weinstein ?? null,
    slope: d.slope ?? null,
    swingSignals: d.swingSignals ?? [],
    entry: d.entry ?? null,         // 觀察名單：右側 (短線) 進場判斷 (server lib/watchlist.js)
    entryLeft: d.entryLeft ?? null, // 觀察名單：左側 (長線) 進場判斷
    startPrice: d.ytdStartPrice ?? null, // null = 視窗沒涵蓋去年底，算不出 YTD
    price20dAgo:  d.price20dAgo  ?? null,
    price60dAgo:  d.price60dAgo  ?? null,
    price120dAgo: d.price120dAgo ?? null,
  };
}

// 觀察名單「進場判斷」膠囊配色 (key 來自 server entryVerdict)
const ENTRY_STYLE = {
  BUY:   { color: "#4ade80", bg: "#052e16", border: "#14532d" },
  TREND: { color: "#60a5fa", bg: "#0c1e3a", border: "#1e3a8a" },
  WAIT:  { color: "#f59e0b", bg: "#2a1d05", border: "#5c3d0a" },
  WATCH: { color: "#94a3b8", bg: "#1e293b", border: "#334155" },
  AVOID: { color: "#ef4444", bg: "#450a0a", border: "#7f1d1d" },
};
// 停損離現價超過這個距離 → 提醒部位要縮小 (風險 = 部位 × 停損距離)
const WIDE_STOP = 0.15;

// ── 長線 / 短線分帳 ──────────────────────────────────────────────────────────
const BOOK_META = {
  long:  { icon: "🐢", label: tk("長線"), sub: tk("左側 · Weinstein 位階"), color: "#60a5fa" },
  swing: { icon: "⚡", label: tk("短線"), sub: tk("右側 · 嚴格停損"),       color: "#fbbf24" },
  all:   { icon: "🌐", label: tk("全部"), sub: tk("全帳戶合併"),            color: "#94a3b8" },
};
const tradeOfHolding = (s) => (s.trade === "swing" ? "swing" : "long");
const inBook = (book, s) => book === "all" || tradeOfHolding(s) === book;

const POS_TYPE_META = {
  Core:      { color: "#60a5fa", bg: "#0c1f3a", border: "#1e3a5f", icon: "🛡️", label: "Core",      sub: tk("核心 · 右側只調整加減碼") },
  Satellite: { color: "#c084fc", bg: "#241335", border: "#4c1d6b", icon: "🛰️", label: "Satellite", sub: tk("衛星 · 右側決定去留") },
  Trade:     { color: "#fbbf24", bg: "#2a1d05", border: "#5c3d0a", icon: "⚡", label: "Trade",     sub: tk("交易 · 右側嚴格停損") },
};

// ── 右側建議動作 ──────────────────────────────────────────────────────────────
// 把均線訊號 + 季線狀態折成 0–4 的危險等級，再依持有目的給出對應動作。
// 危險等級不直接驅動買賣，而是「同一個訊號，不同目的該怎麼做」。
function dangerLevel(maSignal, ma60Label, structKey) {
  // 結構優先：HL 跌破是右側出場的核心訊號，至少拉到危險等級 3。
  const base = (() => {
    if (ma60Label === "明顯轉弱") return 4;            // 低於 MA60 逾 10%
    if (maSignal === "BEARISH") return 3;              // 空頭排列
    if (ma60Label === "站不回" || ma60Label === "跌破待確認") return 3; // 反彈被壓回 / 跌破 5–10%
    if (maSignal === "TURNING" || ma60Label === "季線攻防") return 2;   // MA20走平下彎 / 季線爭奪
    if (maSignal === "WEAKENING") return 1;            // 短線轉弱
    return 0;                                          // 多頭 / 站穩
  })();
  if (structKey === "BROKE") return Math.max(base, 3); // HL 確認跌破 → 結構已壞，出場
  if (structKey === "WARN") return Math.max(base, 2);  // HL 待確認 → 收緊/禁加碼，先別砍
  if (structKey === "DOWN") return Math.max(base, 2);  // 下降結構 → 至少禁加碼
  // FAKE（假跌破已站回）不加危險：結構視為仍在，避免被洗出場
  return base;
}

const RIGHT_SIDE_ACTIONS = {
  Core: [
    { color: "#4ade80", text: tk("續抱／可加碼") },
    { color: "#a3e635", text: tk("續抱 · 正常回檔") },
    { color: "#f59e0b", text: tk("續抱 · 暫停加碼") },
    { color: "#fb923c", text: tk("保留底倉 · 暫停加碼（除非 thesis 變壞）") },
    { color: "#f87171", text: tk("減碼留底倉 · 確認 thesis 是否改變") },
  ],
  Satellite: [
    { color: "#4ade80", text: tk("續抱／可加碼") },
    { color: "#a3e635", text: tk("續抱觀察 · 等站回 MA20") },
    { color: "#f59e0b", text: tk("禁止加碼 · 觀察反彈") },
    { color: "#fb923c", text: tk("反彈減碼 · 不攤平") },
    { color: "#f87171", text: tk("優先汰弱 · 分批出場") },
  ],
  Trade: [
    { color: "#4ade80", text: tk("抱住趨勢") },
    { color: "#a3e635", text: tk("留意 · 準備停損") },
    { color: "#f59e0b", text: tk("收緊停損 · 不加碼") },
    { color: "#fb923c", text: tk("反彈即停損出場") },
    { color: "#f87171", text: tk("直接停損 · 換股") },
  ],
};

function getRightSideAction(posType, maSignal, ma60Label, structKey) {
  const table = RIGHT_SIDE_ACTIONS[posType] || RIGHT_SIDE_ACTIONS.Satellite;
  return table[dangerLevel(maSignal, ma60Label, structKey)];
}

// ── 結論膠囊 (decision capsule) ────────────────────────────────────────────────
// 把「危險等級 + 建議動作 + 加碼訊號」折成單一、顏色分明的頭條結論，讓 MA Alert
// 一眼就能看出「這檔到底該不該處理」。細節（MA/乖離/結構…）收進「顯示明細」。
//   🎯 加碼機會 = 上升結構下的明確右側買點（優先於防守分級顯示）
//   🔴 要處理   danger 3–4 → 減碼 / 停損
//   🟠 觀察     danger 2   → 暫停加碼 / 反彈減碼
//   🟡 留意     danger 1   → 短線轉弱
//   🟢 續抱     danger 0
const DECISION_TIERS = [
  { icon: "🟢", label: tk("續抱"), color: "#4ade80", bg: "#052e16", border: "#14532d" }, // 0
  { icon: "🟡", label: tk("留意"), color: "#eab308", bg: "#422006", border: "#78350f" }, // 1
  { icon: "🟠", label: tk("觀察"), color: "#fb923c", bg: "#431407", border: "#7c2d12" }, // 2
  { icon: "🔴", label: tk("要處理"), color: "#f87171", bg: "#450a0a", border: "#7f1d1d" }, // 3
  { icon: "🔴", label: tk("要處理"), color: "#f87171", bg: "#450a0a", border: "#7f1d1d" }, // 4
];
function getDecisionCapsule(posType, maSignal, ma60Label, structKey, addSignal) {
  const lvl = dangerLevel(maSignal, ma60Label, structKey);
  const action = getRightSideAction(posType, maSignal, ma60Label, structKey);
  // 明確加碼點蓋過防守分級：手上仍在上升結構、剛出現右側買點 → 標成進攻機會
  if (addSignal && addSignal.key === "ADD")
    return { icon: "🎯", tierLabel: t("加碼機會"), color: "#4ade80", bg: "#052e16", border: "#14532d",
             actionText: t(action?.text ?? "續抱／可加碼"), lvl };
  const tier = DECISION_TIERS[lvl] || DECISION_TIERS[0];
  return { icon: tier.icon, tierLabel: t(tier.label), color: tier.color, bg: tier.bg, border: tier.border,
           actionText: action?.text ? t(action.text) : "—", lvl };
}

// ── 綜合結論 v2 (decision verdict) ─────────────────────────────────────────────
// getDecisionCapsule 只吃 MA排列/季線/結構 3 個訊號，導致大盤齊跌時 20+ 檔全都
// 「🔴 要處理·反彈減碼」無法分辨先後、也沒用到 MACD/布林/量能。verdict 把所有指標
// 收斂成一個「能排序 + 能說原因 + 能分還在殺/可能落底」的結論：
//   • severity 0–100：同一危險層再細分先後（先處理誰）
//   • phase：破壞層 (lvl≥2) 再判「還在殺 vs 可能落底」— 用 MACD動能 + 量能 + 布林位置
//   • reason：單一最重的驅動原因，一句話讓你 sanity check
//   • actionText：Satellite 汰弱時依 phase 微調（可能落底→先別追殺、還在殺→優先出場）
function getDecisionVerdict(p) {
  const { posType, maSignal, ma60Status, vsMA60, structKey,
          bollingerStatus, volStatus, macd, addSignal } = p;
  const ma60Label = ma60Status?.label;
  const lvl = dangerLevel(maSignal, ma60Label, structKey);
  const baseAction = getRightSideAction(posType, maSignal, ma60Label, structKey);

  // MACD 週線動能方向 (同 getMacdStatus 的判斷)
  let macdFalling = false, macdEasing = false, macdWeakening = false, macdStrong = false;
  if (macd) {
    const bull = macd.hist >= 0;
    const expanding = Math.abs(macd.hist) > Math.abs(macd.histPrev ?? macd.hist);
    macdFalling   = !bull && expanding;   // 跌勢增強
    macdEasing    = !bull && !expanding;  // 跌勢趨緩 (轉折跡象)
    macdWeakening = bull && !expanding;   // 多方動能轉弱
    macdStrong    = bull && expanding;    // 多方動能增強
  }

  const bl = bollingerStatus?.label || "";
  const vTag = bollingerStatus?.volTag || "";
  const vf = volStatus?.flag;
  const sellingVol = vf === "PDVU";                 // 殺盤放量
  const dryVol = vf === "VD" || vf === "PUVD";      // 量縮 / 價漲量縮

  // ── 嚴重度 0–100：危險層當錨點，再用趨勢深度/動能/量能/布林位置微調 ──
  let sev = ([0, 20, 42, 64, 82][lvl]) ?? 0;
  if (vsMA60 != null && vsMA60 < 0) sev += Math.min(14, Math.abs(vsMA60) * 100 * 0.7); // 破季線越深越急
  if (macdFalling) sev += 8; else if (macdEasing) sev -= 7;
  else if (macdStrong) sev -= 5; else if (macdWeakening) sev += 2;
  if (sellingVol) sev += 9; else if (dryVol) sev -= 5;                 // 殺盤放量加急 / 量縮減急
  if (bl === "弱勢貼下軌") sev += 6;
  else if (/超賣|回檔測下軌/.test(bl)) sev -= 7;                        // 可能反彈 → 降急迫
  sev = Math.max(0, Math.min(100, Math.round(sev)));

  // ── 還在殺 vs 可能落底 (只在破壞/警戒層判斷) ──
  let phase = null, phaseColor = null, phaseIcon = null;
  if (lvl >= 2) {
    let fall = 0, bottom = 0;
    if (macdFalling) fall++; else if (macdEasing) bottom++;
    if (sellingVol) fall++; else if (dryVol) bottom++;
    if (bl === "弱勢貼下軌") fall++;
    else if (/超賣|回檔測下軌/.test(bl) || /量縮/.test(vTag)) bottom++;
    if (fall > bottom)      { phase = tk("還在殺");     phaseColor = "#f87171"; phaseIcon = "🔻"; }
    else if (bottom > fall) { phase = tk("可能落底");   phaseColor = "#38bdf8"; phaseIcon = "🩹"; }
    else                    { phase = tk("續弱待觀察"); phaseColor = "#fbbf24"; phaseIcon = "⏳"; }
  }

  // ── 主因：單一最重的驅動 ──
  let reason;
  if (ma60Label === "明顯轉弱") reason = t("跌破季線逾10%");
  else if (structKey === "BROKE") reason = t("HL結構確認跌破");
  else if (maSignal === "BEARISH") reason = t("均線空頭排列");
  else if (ma60Label === "站不回") reason = t("反彈被季線壓回");
  else if (ma60Label === "跌破待確認") reason = t("跌破季線5–10%");
  else if (maSignal === "TURNING") reason = t("MA20走平下彎");
  else if (structKey === "WARN") reason = t("HL跌破待確認");
  else if (maSignal === "WEAKENING") reason = t("短線跌破MA20");
  else reason = addSignal?.key === "ADD" ? t("上升結構右側買點") : t("趨勢健康");

  // ── 動作文字：Satellite 汰弱時依 phase 微調 ──
  let actionText = baseAction?.text ? t(baseAction.text) : "—";
  if (posType === "Satellite" && lvl >= 3) {
    if (phase === "可能落底") actionText = t("先別追殺 · 等落底訊號再決定");
    else if (phase === "還在殺") actionText = t("續弱優先出場 · 不接刀");
  }

  // tier (加碼機會蓋過防守)
  let tier;
  if (addSignal && addSignal.key === "ADD")
    tier = { icon: "🎯", label: tk("加碼機會"), color: "#4ade80", bg: "#052e16", border: "#14532d" };
  else tier = DECISION_TIERS[lvl] || DECISION_TIERS[0];

  return {
    lvl, severity: sev, phase: phase && t(phase), phaseColor, phaseIcon, reason, actionText,
    icon: tier.icon, tierLabel: t(tier.label), color: tier.color, bg: tier.bg, border: tier.border,
  };
}

// 從 enriched holding (st) 一次算出 verdict，供排序與渲染共用。
function computeVerdict(st) {
  const vsMA20 = st.localPrice != null && st.ma20 != null ? (st.localPrice - st.ma20) / st.ma20 : null;
  const vsMA60 = st.localPrice != null && st.ma60 != null ? (st.localPrice - st.ma60) / st.ma60 : null;
  const ma60Status = getMA60Status(st.localPrice, st.ma60, st.reclaim60);
  const structStatus = getStructStatus(st.structure);
  const bollingerStatus = getBollingerStatus(st.bollinger, st.maSignal, structStatus, st.volStatus);
  const addSignal = getAddSignal(structStatus, st.reclaim20, vsMA20, st.volStatus, st.maSignal, ma60Status?.label);
  return getDecisionVerdict({
    posType: st.posType, maSignal: st.maSignal, ma60Status, vsMA60,
    structKey: structStatus?.key, bollingerStatus, volStatus: st.volStatus,
    macd: st.weinstein?.macd, addSignal,
  });
}

// ── 量能 (volume) status — 放量 / 量縮 + 價漲量縮 旗標 ─────────────────────────
// volRatio = 近5日均量 / 近20日均量。>1 放量、<1 量縮。
// 「價漲量縮」= 近5日價格在漲，但量能明顯低於 20 日均量 — 股癌所說「需要更多觀察」
// 的訊號，不是賣出訊號，只是提醒動能可能轉弱。
function getVolStatus(volMA5, volMA20, prices5) {
  if (volMA5 == null || volMA20 == null || volMA20 === 0) return null;
  const ratio = volMA5 / volMA20;
  // 近期價格趨勢：近5日（約4個交易日）報酬
  const ret5 =
    Array.isArray(prices5) && prices5.length >= 2 && prices5[0] > 0
      ? (prices5[prices5.length - 1] - prices5[0]) / prices5[0]
      : null;
  const priceUp = ret5 != null && ret5 > 0;
  const priceDown = ret5 != null && ret5 < 0;
  const shrinking = ratio < 0.9;   // 近5日均量低於20日均量逾10%
  const surging = ratio >= 1.15;   // 放量逾15%

  // 價漲量縮：最該注意的組合
  if (priceUp && shrinking)
    return { ratio, ret5, flag: "PUVD", icon: "⚠️", label: tk("價漲量縮"), color: "#fbbf24", bg: "#2a1d05", border: "#5c3d0a" };
  // 價跌放量：殺盤，另一個警訊
  if (priceDown && surging)
    return { ratio, ret5, flag: "PDVU", icon: "🔴", label: tk("價跌放量"), color: "#f87171", bg: "#450a0a", border: "#7f1d1d" };
  if (priceUp && surging)
    return { ratio, ret5, flag: "PUVU", icon: "🟢", label: tk("價漲量增"), color: "#4ade80", bg: "#052e16", border: "#14532d" };
  if (shrinking)
    return { ratio, ret5, flag: "VD", icon: "🟡", label: tk("量縮"), color: "#eab308", bg: "#422006", border: "#78350f" };
  if (surging)
    return { ratio, ret5, flag: "VU", icon: "🔵", label: tk("放量"), color: "#38bdf8", bg: "#082f49", border: "#0c4a6e" };
  return { ratio, ret5, flag: "FLAT", icon: "⚪", label: tk("量平"), color: "#94a3b8", bg: "#1e293b", border: "#334155" };
}

const GROUP_COLORS = [
  "#38bdf8",
  "#a78bfa",
  "#f59e0b",
  "#22c55e",
  "#f43f5e",
  "#14b8a6",
  "#eab308",
  "#fb7185",
  "#60a5fa",
  "#c084fc",
  "#34d399",
  "#f97316",
];

const getGroupColor = (group, index) =>
  GROUP_COLORS[index % GROUP_COLORS.length] || "#94a3b8";

