/*
  觀察名單 — 清單操作、代號解析、進場判斷 (純函式，不碰 I/O)
  ==============================================================
  名單存在 public/data/watchlist.json，由儀表板前端透過 POST /api/watchlist 增刪。
  server 的推播 (/api/signals、daily-alert) 讀同一份檔，所以網頁上加的標的出現
  買點也會推播。

  進場判斷 (entryVerdict) 是把已經算好的訊號收斂成一個結論，不另造指標：
    • 週線 30MA 階段 (Weinstein) 有否決權 — Stage 4 不談買點
    • 日線 HH/HL 結構確認跌破 → 不碰
    • 斜率買訊 (getSwingSignals 的 BUY_*) → 可進場
    • Stage 2 但離 MA20 太遠 → 等回踩，不追高
  再附上「停損參考 = 最近波段低點」與「壓力 = 最近波段高點」，讓風報比一眼可見。
*/

const MARKETS = {
  US: [""],
  TW: [".TW", ".TWO"],
  JPN: [".T"],
  KOR: [".KS", ".KQ"],
};
const SUFFIX_RE = /\.(TWO|TW|T|KS|KQ)$/;
// Yahoo 代號只會有英數、點、連字號 (BRK-B、285A.T)；會被拼進 URL，所以白名單。
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,14}$/;

function candidateSymbols(code, market) {
  const c = String(code || "").trim().toUpperCase();
  if (!SYMBOL_RE.test(c) || c.includes("..")) throw new Error(`代號格式不對：${JSON.stringify(code)}`);
  const sufs = MARKETS[market];
  if (!sufs) throw new Error(`不認得的市場：${JSON.stringify(market)} (US / TW / JPN / KOR)`);
  if (SUFFIX_RE.test(c) || market === "US") return [c];
  return sufs.map((s) => c + s);
}

const tickerFromYahoo = (yahoo) => String(yahoo).replace(SUFFIX_RE, "");

const clean = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

// 觀察名單的長短線：swing = 右側 (等訊號確認再進)、long = 左側 (趁拉回分批承接)。
// 沒標的舊資料當 swing — 名單原本的判斷就是右側邏輯。
const TRADES = ["swing", "long"];
function checkTrade(t) {
  if (!TRADES.includes(t)) throw new Error(`trade 必須是 swing / long，收到 ${JSON.stringify(t)}`);
  return t;
}

function addEntry(list, { yahoo, name, group, notes, trade = "swing" }) {
  checkTrade(trade);
  if (list.some((s) => s.yahoo === yahoo)) throw new Error(`${yahoo} 已在觀察名單`);
  return [
    ...list,
    {
      ticker: tickerFromYahoo(yahoo),
      yahoo,
      name: clean(name, 80) || yahoo,
      group: clean(group, 40),
      notes: clean(notes, 200),
      trade,
    },
  ];
}

function removeEntry(list, yahoo) {
  if (!list.some((s) => s.yahoo === yahoo)) throw new Error(`${yahoo} 不在觀察名單`);
  return list.filter((s) => s.yahoo !== yahoo);
}

function updateEntry(list, yahoo, patch) {
  if (!list.some((s) => s.yahoo === yahoo)) throw new Error(`${yahoo} 不在觀察名單`);
  if (patch.trade !== undefined) checkTrade(patch.trade);
  return list.map((s) => {
    if (s.yahoo !== yahoo) return s;
    const next = { ...s };
    if (patch.group !== undefined) next.group = clean(patch.group, 40);
    if (patch.notes !== undefined) next.notes = clean(patch.notes, 200);
    if (patch.trade !== undefined) next.trade = patch.trade;
    return next;
  });
}

// ── 進場判斷 ────────────────────────────────────────────────────────────────
// 乖離 MA20 超過這個值就不追 — 跟 getSwingSignals 的 PULLBACK_BAND (3%) 搭配：
// 3% 以內是回踩點，3~8% 是趨勢中可留意，8% 以上等它回來。
const EXTENDED_DEV20 = 0.08;

const VERDICT_META = {
  BUY:   { rank: 0, icon: "✅", label: "可進場" },
  TREND: { rank: 1, icon: "📈", label: "趨勢中" },
  WAIT:  { rank: 2, icon: "⏳", label: "等回踩" },
  WATCH: { rank: 3, icon: "👀", label: "觀察" },
  AVOID: { rank: 4, icon: "⛔", label: "別碰" },
};

function entryVerdict({ price, ma20, weinstein, structure, swingSignals }) {
  const stage = weinstein?.stage ?? null;
  if (stage == null && !structure) return null;

  const brk = structure?.breakStatus || null;
  const dev20 = price != null && ma20 ? (price - ma20) / ma20 : null;
  const buys = (swingSignals || []).filter((s) => s.side === "buy");

  let key, reason;
  if (stage === 4) {
    key = "AVOID"; reason = "週線 Stage 4 下跌 — 價在向下的 30 週線下，不抄底";
  } else if (brk === "confirmed") {
    key = "AVOID"; reason = "日線 HL 跌破確認 — 上升結構已壞，等新結構成形";
  } else if (brk === "warning") {
    // 剛收破波段低點、還沒確認 — 可能是洗盤也可能是破壞，兩邊都不下注，等它表態
    key = "WATCH"; reason = "日線 HL 跌破待確認 — 等站回 (洗盤) 或確認破壞再決定";
  } else if (buys.length) {
    key = "BUY"; reason = buys.map((s) => s.label).join("、");
  } else if (stage === 2 && dev20 != null && dev20 > EXTENDED_DEV20) {
    key = "WAIT"; reason = `Stage 2 但乖離 MA20 +${(dev20 * 100).toFixed(1)}% — 別追，等回到 MA20 附近`;
  } else if (stage === 2) {
    key = "TREND"; reason = "Stage 2 上漲中、位置不算遠 — 還沒有明確買點，留意回踩";
  } else {
    key = "WATCH";
    reason = stage === 1 ? "Stage 1 築底 — 等突破平台再說"
      : stage === 3 ? "Stage 3 築頂 — 動能轉弱，先觀察"
      : "週線資料不足，只能看日線結構";
  }

  const low = structure?.lastSwingLow ?? null;
  const high = structure?.lastSwingHigh ?? null;
  const stop = low != null && price != null && low < price ? low : null;
  const target = high != null && price != null && high > price ? high : null;

  return {
    key, ...VERDICT_META[key], reason,
    stop, riskPct: stop != null ? (price - stop) / price : null,
    target, upsidePct: target != null ? (target - price) / price : null,
    drawdown: weinstein?.drawdown ?? null, // 距近 52 週高點回落幅度
  };
}

// ── 左側 (長線) 進場判斷 ─────────────────────────────────────────────────────
// 右側等「確認」才進；左側是在長期趨勢沒壞、或跌深後止跌築底時，趁便宜分批承接，
// 願意承受買在確認之前的波動，換更好的成本。全部用週線 (Weinstein) 資料：
//   • 還在破底 (Stage 4 且未止跌)         → 別接刀
//   • Stage 2 回到 30 週線附近             → 分批承接 (長多回測)
//   • 日線布林超賣 + Stage 1/2              → 分批承接 (趨勢沒壞的急跌)
//   • 跌深 ≥20% + 止跌 + 復甦分數 ≥50       → 分批承接 (底部成形，小量)
//   • Stage 2 但離 30 週線太遠              → 等拉回
//   • Stage 3 築頂 / 止跌但底部未成形        → 觀察
// 防守 = 週線平台下緣 (跌破代表底部失敗)；空間 = 回到近 52 週高點。
const NEAR_MA30 = 0.05;      // 30 週線上方 5% 以內算「回到均線附近」
const DEEP_DRAWDOWN = 0.20;  // 距高點回落 20% 以上算跌深
const BASE_RECOVERY = 50;    // 復甦分數門檻 (止跌 + 平台 + 均線走平 ≈ 60)

const LEFT_META = {
  BUY:   { icon: "🧺", label: "分批承接" },
  WAIT:  { icon: "⏳", label: "等拉回" },
  WATCH: { icon: "👀", label: "觀察" },
  AVOID: { icon: "🔪", label: "別接刀" },
};

function leftVerdict({ price, weinstein: w, bollinger }) {
  if (!w || w.stage == null || price == null) return null;
  const { stage, dev, drawdown = 0 } = w;
  const rec = w.recovery || {};
  const score = rec.score ?? 0;
  const pctB = bollinger?.percentB ?? null;
  const devTxt = dev != null ? `${dev >= 0 ? "+" : ""}${(dev * 100).toFixed(1)}%` : "?";

  let key, reason;
  if (stage === 4 && !rec.stoppedFalling) {
    key = "AVOID"; reason = "Stage 4 還在創新低 — 等止跌 (近 4 週不破底) 再談承接";
  } else if (stage === 2 && dev != null && dev <= NEAR_MA30) {
    key = "BUY"; reason = `長多回測 30 週線 (乖離 ${devTxt}) — 左側承接區，跌破均線 3% 以上停手`;
  } else if ((stage === 1 || stage === 2) && pctB != null && pctB <= 0) {
    key = "BUY"; reason = `日線跌破布林下軌 (%B ${pctB.toFixed(2)})、長期趨勢沒壞 — 急跌分批承接`;
  } else if (drawdown >= DEEP_DRAWDOWN && rec.stoppedFalling && score >= BASE_RECOVERY && stage !== 3) {
    key = "BUY"; reason = `距高點 −${(drawdown * 100).toFixed(0)}%、已止跌、底部成形 (復甦 ${score} 分) — 小量分批`;
  } else if (stage === 2) {
    key = "WAIT"; reason = `長期上升中但離 30 週線 ${devTxt} — 長線不追，等回到均線附近`;
  } else if (stage === 3) {
    key = "WATCH"; reason = "Stage 3 築頂 — 左側不在高檔承接，等回到 Stage 1/2";
  } else if (stage === 4) {
    key = "WATCH"; reason = `已止跌但底部還沒成形 (復甦 ${score} 分) — 等平台/均線走平`;
  } else {
    key = "WATCH"; reason = `Stage 1 築底、距高點 −${(drawdown * 100).toFixed(0)}% — 跌得還不夠深或底部未完成 (復甦 ${score} 分)`;
  }

  const pfLow = w.platform?.low ?? null;
  const stop = pfLow != null && pfLow < price ? pfLow : null;
  const upsidePct = drawdown > 0 && drawdown < 1 ? 1 / (1 - drawdown) - 1 : null;
  return {
    key, rank: VERDICT_META[key].rank, ...LEFT_META[key], reason, side: "left",
    stop, riskPct: stop != null ? (price - stop) / price : null,
    target: upsidePct != null ? price * (1 + upsidePct) : null, upsidePct,
    drawdown,
  };
}

module.exports = {
  leftVerdict, TRADES,
  candidateSymbols, tickerFromYahoo, addEntry, removeEntry, updateEntry,
  entryVerdict, VERDICT_META, MARKETS,
};
