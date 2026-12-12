/*
  Home Dashboard — Local Server
  ===================================

  HOW TO RUN:
  1. Save this file as server.js
  2. Open terminal, navigate to the folder
  3. Run: node server.js
  4. Open browser: http://localhost:3456

  That's it! No npm install needed. Zero dependencies.
  The server proxies Yahoo Finance API to avoid CORS issues.
*/

const { ytdBase } = require("./lib/ytd");
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { spawn } = require("child_process");
const { tradeOf, setTrade, isLocalWriter } = require("./lib/book");
const watchlistLib = require("./lib/watchlist");
const FEED = require("./lib/feed");
const todos = require("./lib/todos");
const quotesLib = require("./lib/quotes");
const residencyLib = require("./lib/residency");
const { DOCS: RESIDENCY_DOCS } = require("./public/residency.js");
const calendar = require("./lib/calendar");
const weather = require("./lib/weather");
const youtube = require("./lib/youtube");
const music = require("./lib/music");
const musicSearchCache = new Map(); // 查詢字 → { at, items }
const soldWatch = require("./lib/soldwatch");
const ndcLib = require("./lib/ndc");
const spendingLib = require("./lib/spending");
const spendingStore = require("./lib/spending-store");

// ── Aggregator refresh (runs stock-portfolio/main.py to update portfolio.json) ──
// Triggered by the dashboard on page open so holdings stay fresh without anyone
// remembering to run the script after a trade. Guardrails:
//   • THROTTLE: never re-run within 2 min (IB Flex has request rate limits, and
//     a run takes ~15-40s).
//   • Concurrent requests share one run (no double-spawn).
//   • "changed" compares only trade-driven fields (symbol/qty/cost_basis_local/
//     broker) — NOT price or FX — so the page reloads only when you actually
//     bought/sold, not on every price tick.
const AGG_DIR = process.env.AGG_DIR || path.join(__dirname, "..", "stock-portfolio");
const AGG_PYTHON =
  process.env.AGG_PYTHON || path.join(AGG_DIR, ".venv", "bin", "python");
const FEED_PATH = path.join(__dirname, "public", "data", "portfolio.json");
const NET_WORTH_HISTORY_PATH = path.join(
  __dirname,
  "public",
  "data",
  "net_worth_history.json",
);
const REFRESH_THROTTLE_MS = 120000;
let refresh = { running: false, lastFinish: 0, promise: null };

// ── Schwab OAuth token health ────────────────────────────────────────────────
// Schwab refresh tokens expire ~7 days after they're minted (creation_timestamp
// in the token file). Once expired, main.py can't fetch Schwab holdings until
// you re-run the interactive OAuth flow (browser login). We check on startup and
// auto-launch that flow in a Terminal window only once the token has actually
// expired (or is missing/unreadable) — never before, since a still-valid token
// keeps auto-refreshing on its own.
const SCHWAB_REFRESH_TOKEN_TTL_DAYS = 7;
const SCHWAB_WARN_DAYS = 2; // just a log heads-up this many days out — no re-auth
const SCHWAB_TOKEN_PATH = process.env.SCHWAB_TOKEN_PATH
  ? path.resolve(AGG_DIR, process.env.SCHWAB_TOKEN_PATH)
  : path.join(AGG_DIR, "schwab_token.json");
const SCHWAB_REAUTH_CMD = path.join(AGG_DIR, "reauth_schwab.command");

// Is Schwab turned on in stock-portfolio/.env? (server.js doesn't load dotenv,
// so parse the flag directly.) Returns false if .env is missing/unreadable.
function schwabEnabled() {
  try {
    const env = fs.readFileSync(path.join(AGG_DIR, ".env"), "utf8");
    return /^\s*SCHWAB_ENABLED\s*=\s*true\s*$/im.test(env);
  } catch {
    return false;
  }
}

// Inspect the Schwab token file → { status, daysLeft }.
//   status: "ok" | "expiring" | "expired" | "missing" | "unreadable"
function checkSchwabToken() {
  let raw;
  try {
    raw = fs.readFileSync(SCHWAB_TOKEN_PATH, "utf8");
  } catch {
    return { status: "missing", daysLeft: null };
  }
  let created;
  try {
    created = JSON.parse(raw).creation_timestamp;
  } catch {
    return { status: "unreadable", daysLeft: null };
  }
  if (!created) return { status: "unreadable", daysLeft: null };
  const expiresAt = (created + SCHWAB_REFRESH_TOKEN_TTL_DAYS * 86400) * 1000;
  const daysLeft = (expiresAt - Date.now()) / 86400000;
  if (daysLeft <= 0) return { status: "expired", daysLeft };
  if (daysLeft <= SCHWAB_WARN_DAYS) return { status: "expiring", daysLeft };
  return { status: "ok", daysLeft };
}

// Open the interactive re-auth flow in a Terminal window (macOS). The wrapper
// activates the venv and runs schwab_auth.py, which auto-opens the browser.
// Throttle re-auth launches so a burst of dashboard refreshes (or a startup
// launch immediately followed by a page open) doesn't stack up a pile of
// Terminal windows while you're already mid-login. Shared across all callers.
const SCHWAB_REAUTH_THROTTLE_MS = 5 * 60 * 1000; // 5 min
let lastSchwabReauth = 0;

function launchSchwabReauth() {
  if (Date.now() - lastSchwabReauth < SCHWAB_REAUTH_THROTTLE_MS) return;
  lastSchwabReauth = Date.now();
  if (process.platform !== "darwin") {
    console.log(
      `  ⚠️  Schwab 需重新授權，請手動執行:\n     cd ${AGG_DIR} && source .venv/bin/activate && python schwab_auth.py\n`,
    );
    return;
  }
  if (!fs.existsSync(SCHWAB_REAUTH_CMD)) {
    console.log(`  ⚠️  找不到 ${SCHWAB_REAUTH_CMD}，無法自動開啟授權視窗。`);
    return;
  }
  const child = spawn("open", ["-a", "Terminal", SCHWAB_REAUTH_CMD], {
    detached: true,
    stdio: "ignore",
  });
  child.on("error", (e) =>
    console.log(`  ⚠️  無法開啟授權視窗: ${e.message}`),
  );
  child.unref();
}

// Called on server startup: report Schwab token status and auto-launch re-auth
// only if it's expired, missing, or unreadable.
function checkSchwabAuthOnStartup() {
  if (!schwabEnabled()) return;
  const { status, daysLeft } = checkSchwabToken();
  const days = daysLeft == null ? null : Math.floor(daysLeft);
  switch (status) {
    case "ok":
      console.log(`  🔑 Schwab 授權有效（約剩 ${days} 天）。`);
      break;
    case "expiring":
      // Still valid — main.py keeps auto-refreshing until it actually expires,
      // so we only note it, never interrupt. Re-auth fires on real expiry below.
      console.log(`  ⏳ Schwab 授權即將到期（約剩 ${days} 天）。`);
      break;
    case "expired":
      console.log("  🔒 Schwab 授權已過期，開啟重新授權視窗…");
      launchSchwabReauth();
      break;
    case "missing":
      console.log("  🔒 找不到 Schwab token，開啟授權視窗…");
      launchSchwabReauth();
      break;
    default:
      console.log("  ⚠️  Schwab token 無法讀取，開啟重新授權視窗…");
      launchSchwabReauth();
  }
}

// Runtime guard, called on every dashboard-triggered refresh. The startup check
// only fires once at boot, so a token that expires while the server keeps
// running (refresh tokens last ~7 days) would otherwise never re-prompt until a
// restart. This catches that: a cheap token-file read on each page open, and if
// it's expired/missing/broken we launch re-auth (throttled inside).
function ensureSchwabAuthForRefresh() {
  if (!schwabEnabled()) return;
  // Already launched re-auth recently (from startup or an earlier refresh)?
  // Skip silently so rapid page opens don't repeat the message with no window.
  if (Date.now() - lastSchwabReauth < SCHWAB_REAUTH_THROTTLE_MS) return;
  const { status } = checkSchwabToken();
  if (status === "ok" || status === "expiring") return; // still usable
  console.log(`  🔒 Schwab 授權已失效（${status}），開啟重新授權視窗…`);
  launchSchwabReauth();
}

function feedFingerprint() {
  try {
    const d = JSON.parse(fs.readFileSync(FEED_PATH, "utf8"));
    return JSON.stringify(
      {
        positions: (d.positions || []).map((p) => [
          p.symbol,
          p.qty,
          p.cost_basis_local,
          p.broker,
        ]),
        cash: d.cash || {},
      },
    );
  } catch {
    return "";
  }
}

// returns.py is much heavier (~30-60s: IB Flex + 玉山 + yfinance history/divs),
// so it has its own longer throttle and is only triggered on demand, never on
// every page open.
const RETURNS_THROTTLE_MS = 600000; // 10 min
let returnsRun = { running: false, lastFinish: 0, promise: null };

function runReturns() {
  return new Promise((resolve) => {
    let stderr = "";
    // stdin "ignore": a stray interactive prompt (e.g. getpass) gets EOF and fails
    // fast instead of blocking forever — that left the 🔄 重算 button dead.
    const child = spawn(AGG_PYTHON, ["returns.py"], {
      cwd: AGG_DIR, env: process.env, stdio: ["ignore", "ignore", "pipe"],
    });
    const killer = setTimeout(() => {
      stderr += "\nreturns.py timed out after 180s";
      child.kill("SIGKILL");
    }, 180000);
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => { clearTimeout(killer); resolve({ code: -1, error: e.message }); });
    child.on("exit", (code) => {
      clearTimeout(killer);
      resolve({ code, error: code === 0 ? null : stderr.slice(-400) });
    });
  });
}

function runAggregator() {
  const before = feedFingerprint();
  return new Promise((resolve) => {
    let stderr = "";
    const child = spawn(AGG_PYTHON, ["main.py"], {
      cwd: AGG_DIR,
      env: process.env,
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => resolve({ code: -1, changed: false, error: e.message }));
    child.on("exit", (code) => {
      if (code === 0) syncSoldToWatchlist();
      const after = feedFingerprint();
      resolve({
        code,
        changed: after !== "" && after !== before,
        error: code === 0 ? null : stderr.slice(-400),
      });
    });
  });
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error("request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function upsertNetWorthSnapshot(snapshot) {
  const now = new Date();
  const localDate = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  const date = snapshot.date || localDate;
  const row = {
    date,
    generated_at: now.toISOString(),
    source: "dashboard-live",
    stock_usd: Math.round(Number(snapshot.stock_usd || 0) * 100) / 100,
    cash_usd: Math.round(Number(snapshot.cash_usd || 0) * 100) / 100,
    cash_equiv_usd:
      Math.round(Number(snapshot.cash_equiv_usd || 0) * 100) / 100,
    total_assets_usd:
      Math.round(Number(snapshot.total_assets_usd || 0) * 100) / 100,
  };
  if (!Number.isFinite(row.total_assets_usd) || row.total_assets_usd <= 0) {
    throw new Error("invalid total_assets_usd");
  }

  let history = [];
  try {
    const data = JSON.parse(fs.readFileSync(NET_WORTH_HISTORY_PATH, "utf8"));
    if (Array.isArray(data)) history = data;
  } catch {
    history = [];
  }
  history = history.filter((r) => r.date !== row.date);
  history.push(row);
  history = history.sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-3650);
  fs.mkdirSync(path.dirname(NET_WORTH_HISTORY_PATH), { recursive: true });
  fs.writeFileSync(NET_WORTH_HISTORY_PATH, JSON.stringify(history, null, 2));
  return { row, count: history.length };
}
// 預設 3456 (launchd 背景常駐用的埠)。PORT 可覆寫，方便在不打擾背景服務的
// 情況下另起一個測試實例：PORT=3457 node server.js
const PORT = Number(process.env.PORT) || 3456;
// 只聽本機：持股資料（之後還有下單）不能讓同網路的人連進來。
const HOST = process.env.HOST || "127.0.0.1";

// Proxy Yahoo Finance — current price (1d)
function proxyYahoo(symbol) {
  return new Promise((resolve, reject) => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`;
    https
      .get(url, { headers: { "User-Agent": "Mozilla/5.0" } }, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error("Invalid JSON from Yahoo"));
          }
        });
      })
      .on("error", reject);
  });
}

// Proxy Yahoo Finance — historical data (for MA25, benchmark YTD, etc.)
function proxyYahooHistory(symbol, range, interval) {
  return new Promise((resolve, reject) => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
    https
      .get(url, { headers: { "User-Agent": "Mozilla/5.0" } }, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error("Invalid JSON from Yahoo"));
          }
        });
      })
      .on("error", reject);
  });
}

// ── HH/HL swing-structure detection ─────────────────────────────────────────
// Philosophy: HH/HL is the *fact* (price structure); MA is only a filter.
// We find swing pivots (fractals) on daily bars, then compare the last two
// swing highs and last two swing lows:
//   HH = last swing high > previous swing high
//   HL = last swing low  > previous swing low
//   up   = HH && HL   (higher highs AND higher lows → uptrend intact)
//   down = LH && LL   (lower highs AND lower lows → downtrend)
//   range= mixed      (consolidation / potential transition)
// Exit signal = current price breaks the last confirmed swing low (HL broken).

// A pivot high at i (strength k): highs[i] strictly greater than the k bars on
// each side. Pivot low symmetric on lows[i]. Bars within k of the right edge
// are NOT yet confirmed, so the "last swing" is always a settled turning point.
function detectSwings(highs, lows, k) {
  const n = highs.length;
  const pivots = [];
  for (let i = k; i < n - k; i++) {
    let isHigh = highs[i] != null;
    let isLow = lows[i] != null;
    for (let j = i - k; j <= i + k && (isHigh || isLow); j++) {
      if (j === i || highs[j] == null || lows[j] == null) continue;
      if (highs[j] >= highs[i]) isHigh = false;
      if (lows[j] <= lows[i]) isLow = false;
    }
    if (isHigh) pivots.push({ idx: i, price: highs[i], type: "H" });
    else if (isLow) pivots.push({ idx: i, price: lows[i], type: "L" });
  }
  return pivots;
}

// Enforce alternating H/L: if two same-type pivots are adjacent, keep the more
// extreme one (higher high / lower low). Prevents noise from double-counting.
function cleanSwings(pivots) {
  const out = [];
  for (const p of pivots) {
    const last = out[out.length - 1];
    if (last && last.type === p.type) {
      const moreExtreme = p.type === "H" ? p.price > last.price : p.price < last.price;
      if (moreExtreme) out[out.length - 1] = p;
    } else {
      out.push(p);
    }
  }
  return out;
}

// 假跌破 (false breakout) filter. 「HL跌破是警報，不是判決書。」
//   confirmDays  收盤確認：需要連續 N 根收盤跌破才算「確認」，1 根只算「待確認」。
//   buffer       容忍刺破：跌破幅度需 > buffer% 才計入，濾掉貼著低點的雜訊掃單。
// 回傳的 break 分級（配合 closes 逐日回看 lastL 之後的走勢）：
//   null       未跌破 — 結構完好
//   "reclaimed"曾跌破但已站回 — 典型洗盤 / 流動性掃單，結構視為仍在
//   "warning"  現價收在低點下方，但天數不足 or 之後仍創過高 — 警報，尚未確認
//   "confirmed"連續收盤跌破 + 跌破後未再創高（HH消失） — 真破，右側出場
function classifyBreak(closes, highs, lastL, lastH, confirmDays, buffer) {
  if (lastL == null) return null;
  const low = lastL.price;
  const start = lastL.idx + 1;
  const n = closes.length;
  if (start >= n) return null;

  const below = (c) => c != null && c < low * (1 - buffer);
  let everBroke = false;
  let newHighAfterBreak = false;
  const highRef = lastH ? lastH.price : Infinity;
  for (let i = start; i < n; i++) {
    if (below(closes[i])) everBroke = true;
    // 跌破之後又收上「跌破前的擺盪高點」→ HH 尚未消失（洗盤後再攻）
    if (everBroke && closes[i] != null && closes[i] > highRef) newHighAfterBreak = true;
  }
  if (!everBroke) return null;

  const currentlyBelow = below(closes[n - 1]);
  if (!currentlyBelow) return "reclaimed"; // 破了又站回 = 假跌破

  // 連續收在低點下方的天數（時間確認）
  let daysBelow = 0;
  for (let i = n - 1; i >= start && below(closes[i]); i--) daysBelow++;

  if (daysBelow >= confirmDays && !newHighAfterBreak) return "confirmed";
  return "warning";
}

function computeStructure(highs, lows, closes, timestamps, currentPrice, k) {
  const raw = detectSwings(highs, lows, k);
  const swings = cleanSwings(raw);
  const sh = swings.filter((s) => s.type === "H");
  const sl = swings.filter((s) => s.type === "L");
  const lastH = sh[sh.length - 1] || null;
  const prevH = sh[sh.length - 2] || null;
  const lastL = sl[sl.length - 1] || null;
  const prevL = sl[sl.length - 2] || null;

  const hh = lastH && prevH ? lastH.price > prevH.price : null; // Higher High?
  const hl = lastL && prevL ? lastL.price > prevL.price : null; // Higher Low?

  let state = "unknown";
  if (hh != null && hl != null) {
    if (hh && hl) state = "up";
    else if (!hh && !hl) state = "down";
    else state = "range";
  } else if (hh != null || hl != null) {
    state = "range";
  }

  // 收盤跌破的原始警報（供參考）
  const brokeLow =
    currentPrice != null && lastL != null ? currentPrice < lastL.price : false;
  // 三重過濾後的分級判定 — 收盤(0.5%緩衝) + 2根確認 + HH消失
  const breakStatus = classifyBreak(closes, highs, lastL, lastH, 2, 0.005);

  return {
    state,
    hh,
    hl,
    lastSwingHigh: lastH ? lastH.price : null,
    lastSwingLow: lastL ? lastL.price : null,
    prevSwingHigh: prevH ? prevH.price : null,
    prevSwingLow: prevL ? prevL.price : null,
    brokeLow,
    breakStatus,
    swings: swings.slice(-6).map((s) => ({
      t: timestamps[s.idx] ?? null,
      price: s.price,
      type: s.type,
    })),
  };
}

// ── 日線均線斜率 (MA slope) — 波段方向的量化確認 ─────────────────────────────
// 延續本檔的哲學：結構(HH/HL)是事實、均線是濾鏡。斜率補的是均線濾鏡缺的那一半——
// 「價在均線上」只說了位置，沒說均線自己往哪走、走多快。斜率把方向量化成「每日 %」：
//   MA60 斜率 = 波段方向 (能不能碰)   · MA20 斜率 = 進出時機 (什麼價位)
// 而波段的起點與終點，看的不是斜率的「值」，是斜率的「轉折」(二階變化)：
//   由平/降轉升 = 起漲 · 由升轉平 = 第一警訊 · 由升/平轉降 = 波段轉空 · 由降轉平 = 打底
//
// 取樣用最小平方法擬合整段均線，而非頭尾兩點相減 — 端點法會被單一天的跳空決定方向，
// 迴歸法讓整個視窗一起投票。回傳值以視窗均值正規化成「每日 %」，跨股票/跨幣別可比較。
// (現有的 ma20prev 只是「MA20 vs 5 日前」的粗略端點比較，僅供 MA 排列標籤沿用。)

// 斜率分級門檻 (單位：%/日)。要調整靈敏度就改這裡。預設值的推導：
//   MA20 flat=0.05 — 20 日均線一天動不到 0.05% (年化約 12%) 實質是橫的
//   MA20 steep=0.35 — 均線本身每天漲 0.35% 已是噴出級別，配合乖離用來抓過熱
//   MA60 收緊到 0.03 / 0.20 — 季線本來就鈍，套用同一組門檻會幾乎全判走平
const SLOPE_BANDS = {
  ma20: { flat: 0.05, steep: 0.35 },
  ma60: { flat: 0.03, steep: 0.2 },
};
// 斜率取樣視窗 (交易日)。MA20 用 10 日、MA60 用 20 日 — 約各自週期的一半，
// 短到能及時反應轉折，長到不會被 2~3 天的雜訊翻盤。
const SLOPE_LOOKBACK = { ma20: 10, ma60: 20 };

// 均線序列，index 對齊 closes；不足期數者為 null。
function maSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) sum -= closes[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

// 最小平方法斜率 → 每日 %。end 為 exclusive；視窗內含 null 則回 null (資料不足)。
function lsSlopePct(series, end, len) {
  if (end - len < 0 || end > series.length) return null;
  const win = series.slice(end - len, end);
  if (win.some((v) => v == null)) return null;
  const N = win.length;
  const meanX = (N - 1) / 2;
  const meanY = win.reduce((a, b) => a + b, 0) / N;
  if (meanY === 0) return null;
  let num = 0, den = 0;
  for (let i = 0; i < N; i++) {
    num += (i - meanX) * (win[i] - meanY);
    den += (i - meanX) * (i - meanX);
  }
  if (den === 0) return null;
  return ((num / den) / meanY) * 100; // 每日變化 % (相對均線水位)
}

// 「剛轉折」的天數上限 — 現行方向持續不超過這麼多天，才算轉折還新鮮、值得當進出訊號。
// 超過就只是「方向持續中」，不該每天再報一次。
const SLOPE_FRESH_DAYS = 20;
// 回看多少天去找上一個方向 (夠長才抓得到緩慢的頭部/底部)
const SLOPE_REGIME_MAX = 70;

// 單一均線的斜率狀態。
// 關鍵設計：不是拿「前一個等長視窗」硬比 — 那樣標籤只存活約 10 天，兩條均線的轉折
// 幾乎不可能在同一天成立，複合條件就永遠湊不齊。改成往回滾算，找出「現行方向持續
// 了幾天 (heldDays)」與「在那之前是什麼方向 (prevDir)」。轉折標籤因此在整個方向
// 區間內都成立，可穩定與另一條均線的狀態組合，再用 fresh 控制時效。
//
// 順帶一個必然現象：均線由升轉降一定會經過 flat，所以 turnDown 之前必先出現
// flattening、turnUp 之前必先出現 bottoming — 天然形成「警示 → 確認」兩段式訊號。
function slopeState(series, len, bands) {
  const n = series.length;
  const pct = lsSlopePct(series, n, len);
  if (pct == null) return null;

  const classify = (s) =>
    s == null ? null
    : s >= bands.steep ? "steep"      // 陡升
    : s > bands.flat ? "rising"       // 上升
    : s <= -bands.steep ? "plunging"  // 陡降
    : s < -bands.flat ? "falling"     // 下彎
    : "flat";                         // 走平

  const isUp = (d) => d === "rising" || d === "steep";
  const isDown = (d) => d === "falling" || d === "plunging";
  // 把 steep/rising 併為「升」、plunging/falling 併為「降」再比較，否則 rising→steep
  // 這種「同方向加速」會被誤判成方向改變。
  const regime = (d) => (isUp(d) ? "up" : isDown(d) ? "down" : "flat");

  const dir = classify(pct);
  const nowRegime = regime(dir);

  // 往回滾算，找現行 regime 是從第幾天開始的
  let heldDays = 1;
  let prevDir = null;
  const maxBack = Math.min(SLOPE_REGIME_MAX, n - len);
  for (let k = 1; k <= maxBack; k++) {
    const d = classify(lsSlopePct(series, n - k, len));
    if (d == null) break;
    if (regime(d) === nowRegime) { heldDays++; continue; }
    prevDir = d;
    break;
  }
  const prevRegime = prevDir ? regime(prevDir) : null;
  // 轉折前那一段的斜率值 — 供「+0.42%/日 → -0.05%/日」這種說明文字用
  const prevPct = prevDir ? lsSlopePct(series, n - heldDays, len) : null;

  let turn = null;
  if (prevRegime && prevRegime !== nowRegime) {
    if (nowRegime === "up") turn = "turnUp";                               // 起漲
    else if (nowRegime === "down") turn = "turnDown";                      // 轉空
    else turn = prevRegime === "up" ? "flattening" : "bottoming";          // 由升轉平 / 由降轉平
  }
  return { pct, prevPct, dir, prevDir, turn, heldDays, fresh: heldDays <= SLOPE_FRESH_DAYS };
}

// 兩條均線的斜率 + 是否同向 (align)。
// 資料量需求：MA20 斜率需 20+2×10-1=39 根、MA60 斜率需 60+2×20-1=99 根。
// 儀表板抓 6mo (約 126 根) 剛好夠；bars 不足時該層回 null，訊號自動降級而非亂猜。
function computeSlope(closes) {
  const s20 = slopeState(maSeries(closes, 20), SLOPE_LOOKBACK.ma20, SLOPE_BANDS.ma20);
  const s60 = slopeState(maSeries(closes, 60), SLOPE_LOOKBACK.ma60, SLOPE_BANDS.ma60);
  const up = (d) => d === "rising" || d === "steep";
  const down = (d) => d === "falling" || d === "plunging";
  let align = null;
  if (s20 && s60) {
    if (up(s20.dir) && up(s60.dir)) align = "up";            // 雙線同揚 — 波段最健康
    else if (down(s20.dir) && down(s60.dir)) align = "down"; // 雙線同跌 — 別碰
    else if (s20.dir === "flat" && s60.dir === "flat") align = "flat"; // 雙線走平 — 無方向
    else align = "mixed";                                    // 分歧 — 轉折或整理中
  }
  return { ma20: s20, ma60: s60, align };
}

// 斜率/百分比的顯示格式 — 訊號說明與 Telegram 推播共用
const fmtSlope = (v) => (v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2) + "%/日");
const fmtPctSigned = (v) => (v == null ? "—" : (v >= 0 ? "+" : "") + (v * 100).toFixed(1) + "%");
// HH/HL 結構的一句話描述 (訊號說明用)
const STRUCT_TEXT = { up: "上升(HH+HL)", down: "下降(LH+LL)", range: "盤整/轉折" };
const BREAK_TEXT = { confirmed: "HL確認跌破", warning: "HL跌破待確認", reclaimed: "假跌破已站回" };
function structDesc(structure) {
  if (!structure) return "—";
  const base = STRUCT_TEXT[structure.state] || structure.state || "—";
  const brk = BREAK_TEXT[structure.breakStatus];
  return brk ? `${base}·${brk}` : base;
}

// ── 波段買賣訊號 (swing signals) — 斜率主判，結構/位置/量能為輔 ────────────────
// 只在「斜率說話」時出訊號，其餘留白 — 低頻、事件驅動，天天亮燈的訊號沒有資訊量。
// 每條規則都是【斜率條件】+【價格位置確認】，缺一不可：斜率轉折沒有價格配合，
// 常只是均線的數學慣性；價格破線沒有斜率配合，常只是上升趨勢裡的正常回檔。
//
// role="hold" 給持股 (買賣都報)；role="watch" 給觀察名單 (只報買點，賣訊對沒持有的人是雜訊)。
const SWING_SIGNAL_META = {
  // ── 賣出 / 減碼 (防守優先，故排序在前) ──
  SELL_STRUCT_BREAK: { side: "sell", level: "strong", icon: "⚠️", label: "結構破壞出場",
    desc: "HL 確認跌破 + MA20 斜率已下彎 — 事實(結構)與濾鏡(斜率)同時轉空，右側出場" },
  SELL_TREND_END:    { side: "sell", level: "strong", icon: "🔴", label: "波段結束",
    desc: "MA60 斜率轉平/轉負 + 價跌破季線 — 中期波段方向已變，不是回檔而是結束" },
  SELL_MA20_DOWN:    { side: "sell", level: "action", icon: "🟠", label: "波段轉弱·減碼",
    desc: "MA20 斜率轉為下彎 + 價在 MA20 下方，但 MA60 仍上升 — 短波段結束、中期未壞，減碼不清倉" },
  TRIM_PARABOLIC:    { side: "trim", level: "action", icon: "🌡️", label: "斜率過熱·分批",
    desc: "MA20 斜率達陡升級別且乖離過大 — 拋物線末段，分批獲利了結，不是看空" },
  SELL_MA20_FLATTEN: { side: "sell", level: "warn", icon: "🟡", label: "斜率走平警示",
    desc: "MA20 斜率由升轉平 + 價跌破 MA20 — 動能第一警訊，收緊停損、停止加碼，先別砍" },
  // ── 買進 / 加碼 ──
  BUY_TREND_START:   { side: "buy", level: "strong", icon: "🚀", label: "波段起漲",
    desc: "MA60 斜率由平/降轉升 + 價站上季線 + MA20 同向 — 波段起點，風報比最好的第一批進場" },
  BUY_SHAKEOUT:      { side: "buy", level: "action", icon: "🎯", label: "洗盤結束",
    desc: "假跌破已站回 + 斜率未轉負 — 結構沒壞的洗盤結束，低風險進場點" },
  BUY_PULLBACK:      { side: "buy", level: "action", icon: "🎯", label: "回踩進場",
    desc: "MA20/MA60 斜率同步上升 + 價回到 MA20 附近且結構未破 — 順勢回踩點，停損設最近 HL 下方" },
  BUY_BOTTOMING:     { side: "buy", level: "warn", icon: "👀", label: "打底轉強",
    desc: "MA60 斜率由降轉平 + MA20 斜率轉升 + 價站上季線 — 落底轉強的早期跡象，觀察不重壓" },
};
// 嚴重度排序 = 物件宣告順序 (賣訊在前 = 防守優先，與儀表板 dangerLevel 的哲學一致)
const SWING_SIGNAL_ORDER = Object.keys(SWING_SIGNAL_META);

// 過熱判定門檻：MA20 陡升 + 乖離 MA20 超過此值 → 拋物線末段
const PARABOLIC_DEV = 0.18;
// 「回踩到 MA20 附近」的容忍帶
const PULLBACK_BAND = 0.03;
// 「確實跌破季線」的緩衝 — 沿用 computeWeinstein 的 lostMA 同一個 3%，避免價格貼著
// MA60 上下擺盪就被判波段結束。宣告「波段結束」是重話，要求它離開季線有點距離。
const LOST_MA60 = 0.03;

function getSwingSignals(ctx) {
  const { slope, structure, weinstein, price, ma20, ma60, reclaim20, role } = ctx;
  const s20 = slope?.ma20 || null;
  const s60 = slope?.ma60 || null;
  if (!s20 || price == null || ma20 == null) return [];

  const up = (d) => d === "rising" || d === "steep";
  const down = (d) => d === "falling" || d === "plunging";
  const dev20 = (price - ma20) / ma20;
  const dev60 = ma60 != null ? (price - ma60) / ma60 : null;
  const aboveMA60 = dev60 != null ? dev60 >= 0 : null;
  const lostMA60 = dev60 != null && dev60 < -LOST_MA60; // 確實跌破季線 (留 3% 緩衝)
  const brk = structure?.breakStatus || null;
  const structUp = structure?.state === "up";
  // 週線 30MA 的否決權：Stage 4 (價跌破向下的 30 週線) 不談任何買點。
  // 日線斜率再漂亮，週線大環境還在下跌就只是反彈。
  const weeklyVeto = weinstein?.stage === 4;

  const hits = [];
  const add = (key, note) => hits.push({ key, ...SWING_SIGNAL_META[key], note });

  // ── 賣訊 (僅持股) ──
  if (role === "hold") {
    if (brk === "confirmed" && !up(s20.dir))
      add("SELL_STRUCT_BREAK", `結構跌破確認，MA20 斜率 ${fmtSlope(s20.pct)}`);

    // 加上 !up(s20.dir)：MA60 走平/下彎且價在季線下，但 MA20 正在翻揚，那是反彈/打底
    // 的樣子，不是波段結束。少了這個條件會把剛落底轉強的股票標成該賣。
    if (s60 && lostMA60 && !up(s20.dir) &&
        (s60.turn === "flattening" || s60.turn === "turnDown" || down(s60.dir)))
      add("SELL_TREND_END", `MA60 斜率 ${fmtSlope(s60.pct)}（前段 ${fmtSlope(s60.prevPct)}），MA20 ${fmtSlope(s20.pct)}，價低於季線 ${fmtPctSigned(dev60)}`);

    // 必須「斜率轉弱」+「結構已不健康」兩者兼具。只有 MA20 下彎、HH/HL 結構還完好，
    // 那是上升趨勢中的正常回檔 — 依本檔一貫的哲學 (出場看 HL 破壞，不看跌破 MA)，
    // 回檔不是賣訊，反而可能是下面 BUY_PULLBACK 的進場點。少了這個條件，一次市場
    // 全面回檔就會同時對十幾檔喊減碼，等於沒有資訊量。
    // breakStatus 的優先權高於 state (與前端 getStructStatus 一致)：「假跌破已站回」
    // 依定義就是洗盤、結構視為仍在，即使 state 還記著 down 也不算破壞 — 否則就是
    // 在洗盤最低點喊減碼，正好被洗出場。
    const structDamaged =
      brk === "confirmed" || brk === "warning" || (brk == null && !structUp);
    if (s20.turn === "turnDown" && s20.fresh && dev20 < 0 && s60 && up(s60.dir) && structDamaged)
      add("SELL_MA20_DOWN", `MA20 斜率 ${fmtSlope(s20.prevPct)} → ${fmtSlope(s20.pct)}（轉降 ${s20.heldDays} 天），MA60 仍上升 ${fmtSlope(s60.pct)}，結構 ${structDesc(structure)}`);

    if (s20.dir === "steep" && dev20 > PARABOLIC_DEV)
      add("TRIM_PARABOLIC", `MA20 斜率 ${fmtSlope(s20.pct)}，乖離 MA20 ${fmtPctSigned(dev20)}`);

    if (s20.turn === "flattening" && s20.fresh && dev20 < 0)
      add("SELL_MA20_FLATTEN", `MA20 斜率 ${fmtSlope(s20.prevPct)} → ${fmtSlope(s20.pct)}（走平 ${s20.heldDays} 天），價低於 MA20 ${fmtPctSigned(dev20)}`);
  }

  // ── 買訊 (持股=加碼、觀察名單=進場) ──
  if (!weeklyVeto && brk !== "confirmed") {
    if (s60 && s60.turn === "turnUp" && s60.fresh && aboveMA60 && up(s20.dir))
      add("BUY_TREND_START", `MA60 斜率 ${fmtSlope(s60.prevPct)} → ${fmtSlope(s60.pct)}（轉升 ${s60.heldDays} 天），MA20 ${fmtSlope(s20.pct)}`);

    if (brk === "reclaimed" && !down(s20.dir))
      add("BUY_SHAKEOUT", `假跌破站回，MA20 斜率 ${fmtSlope(s20.pct)}`);

    if (s60 && up(s60.dir) && up(s20.dir) && (structUp || brk === "reclaimed") &&
        (Math.abs(dev20) <= PULLBACK_BAND || reclaim20 === "reclaimed") &&
        !(s20.dir === "steep" && dev20 > PARABOLIC_DEV))
      add("BUY_PULLBACK", `雙線同揚（MA20 ${fmtSlope(s20.pct)}／MA60 ${fmtSlope(s60.pct)}），乖離 MA20 ${fmtPctSigned(dev20)}`);

    // 這裡刻意只要求 MA20「方向為升」而非「當日轉升」— 均線由降轉升必經走平，
    // 要求兩條均線同日轉折等於永遠湊不齊。MA60 打底 + MA20 已翻揚 + 價站上季線，
    // 就是 Stage 1→2 的教科書早期跡象。
    if (s60 && s60.turn === "bottoming" && up(s20.dir) && aboveMA60)
      add("BUY_BOTTOMING", `MA60 斜率 ${fmtSlope(s60.prevPct)} → ${fmtSlope(s60.pct)}（打底 ${s60.heldDays} 天），MA20 已翻揚 ${fmtSlope(s20.pct)}`);
  }

  hits.sort((a, b) => SWING_SIGNAL_ORDER.indexOf(a.key) - SWING_SIGNAL_ORDER.indexOf(b.key));
  return hits;
}

// ── Weinstein 四階段分析 (weekly, 30-week MA) ───────────────────────────────
// 用「週線 + 30 週均線」判斷個股在市場循環的哪個階段，並近似偵測平台(Platform)
// 與 Base 編號。延續上面 HH/HL 的哲學：階段是「趨勢事實」，30 週均線斜率是主濾鏡。
//   Stage 1 築底：MA30 由跌轉平、價格在均線附近震盪 → 觀察等突破，不急買
//   Stage 2 上漲：價站上「向上」的 MA30 → 最值得持有
//   Stage 3 築頂：MA30 由升轉平、價格高檔震盪 → 保護獲利、停止加碼
//   Stage 4 下跌：價跌破「向下」的 MA30 → 退出、不抄底
// Base 遵循「先抓平台，再抓突破，最後累加」的思路——比目視判斷 Base 客觀，但仍屬
// 近似 (Weinstein 自己也說 Base 辨識需要經驗)，UI 上以「約」呈現。
function computeWeinstein(closes, highs, lows, volumes, timestamps) {
  const n = closes.length;
  const MA_PERIOD = 30;      // 30 週均線
  const SLOPE_LOOKBACK = 5;  // 斜率取樣：MA30 現在 vs 5 週前
  const FLAT = 0.005;        // 5 週內變動 < ±0.5% 視為走平
  if (n < MA_PERIOD + SLOPE_LOOKBACK) return null; // 週數不足 (需 ~35 週 / 約 8 個月)

  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  // 30 週均線序列 (index 對齊 closes)
  const ma = new Array(n).fill(null);
  for (let i = MA_PERIOD - 1; i < n; i++) ma[i] = avg(closes.slice(i - MA_PERIOD + 1, i + 1));

  const maNow = ma[n - 1];
  const maPrev = ma[n - 1 - SLOPE_LOOKBACK];              // 5 週前
  const maPrior = ma[n - 1 - 2 * SLOPE_LOOKBACK] ?? null; // 10 週前 (可能不足)
  const price = closes[n - 1];

  const slope = maPrev ? (maNow - maPrev) / maPrev : 0;
  const priorSlope = maPrior ? (maPrev - maPrior) / maPrior : 0;
  const rising = slope > FLAT, falling = slope < -FLAT;
  const maDir = rising ? "rising" : falling ? "falling" : "flat";
  const above = price >= maNow;
  const dev = (price - maNow) / maNow;
  // 從近 52 週高點回落幅度 — 用來區分「往上貼均線(初升)」與「從高點摔回均線(回測)」
  const recentHigh = Math.max(...highs.slice(-52));
  const drawdown = recentHigh > 0 ? (recentHigh - price) / recentHigh : 0;

  // ── 階段判斷 (斜率 + 價格相對30週線位置) ─────────────────────────────────
  // 關鍵：只有『價站上向上的均線』才算 Stage 2。跌破上升中的均線逾 3% =
  // 首個轉弱/派發警報 (Stage 3)——多頭市場裡 30週線幾乎都在升，光看斜率會把
  // 已經回落均線下的弱股也誤判成 Stage 2。
  const lostMA = dev < -0.03; // 明確跌破30週線 (>3%，留 3% 緩衝避免貼線雜訊)
  let stage, weakening = false;
  if (rising && !lostMA) stage = 2;                          // 站上向上均線 → Stage 2
  else if (rising && lostMA) { stage = 3; weakening = true; } // 跌破上升均線 → 轉弱(派發初期)
  else if (falling && !above) stage = 4;                     // 向下均線 + 價在下 → Stage 4
  else if (falling && above) stage = priorSlope > FLAT ? 3 : 1; // 向下但價在上：頂部反彈/打底反彈
  else stage = above ? 3 : 1;                                // 均線走平：高檔築頂 / 低檔築底
  const pullback = weakening;      // 跌破上升均線 = 轉弱 (日線結構欄另有 HL 判斷)
  const bounce = falling && above; // 向下均線但價在上 = 逆勢反彈

  // ── 平台 / Base 偵測 ────────────────────────────────────────────────────
  // 平台 = 連續 >= MIN_BASE_WEEKS 週、區間 (最高-最低)/最低 <= BOX_PCT 的橫盤帶。
  const MIN_BASE_WEEKS = 5, BOX_PCT = 0.20;
  const platforms = [];
  let s = 0;
  while (s < n) {
    let hi = highs[s], lo = lows[s], e = s, j = s + 1;
    while (j < n) {
      const nhi = Math.max(hi, highs[j]), nlo = Math.min(lo, lows[j]);
      if (nlo > 0 && (nhi - nlo) / nlo <= BOX_PCT) { hi = nhi; lo = nlo; e = j; j++; }
      else break;
    }
    if (e - s + 1 >= MIN_BASE_WEEKS) { platforms.push({ start: s, end: e, high: hi, low: lo }); s = e + 1; }
    else s++;
  }

  // 當前推進段起點 = 最近一次 MA30「非上升」的那一週 (推進段自其後算起)。
  // 若整段皆上升，則自 MA 首個有效週起算。
  let advanceStart = MA_PERIOD - 1;
  for (let i = n - 1; i >= MA_PERIOD - 1 + SLOPE_LOOKBACK; i--) {
    const sl = (ma[i] - ma[i - SLOPE_LOOKBACK]) / ma[i - SLOPE_LOOKBACK];
    if (sl <= FLAT) { advanceStart = i; break; }
  }

  // Base 數 = 推進段內「已突破 (後續收盤收上平台高點)」的平台個數。
  let baseCount = 0;
  for (const pf of platforms) {
    if (pf.end < advanceStart) continue;
    let brokeOut = false;
    for (let i = pf.end + 1; i < n; i++) if (closes[i] > pf.high) { brokeOut = true; break; }
    if (brokeOut) baseCount++;
  }

  // 當前平台狀態 (最後一個平台；若延伸到最近 ~1 個月內則視為 active)
  const lastPf = platforms.length ? platforms[platforms.length - 1] : null;
  let platform = null;
  if (lastPf) {
    let status;
    if (price > lastPf.high) status = "breakout";      // 突破上緣
    else if (price < lastPf.low) status = "breakdown"; // 跌破下緣
    else status = "inside";                            // 平台內
    platform = {
      high: lastPf.high, low: lastPf.low,
      weeks: lastPf.end - lastPf.start + 1,
      active: lastPf.end >= n - 4,
      status,
    };
  }

  // ── Stage 2 細分 2A / 2 / 2B / 回測 ─────────────────────────────────────
  // (此時 dev 必 > -3%，因 lostMA 已歸到 Stage 3)
  let stageSub = null;
  if (stage === 2) {
    if (dev > 0.30 || baseCount >= 4) stageSub = "2B";                     // 後期/延伸：乖離大 or Base 多
    else if (drawdown >= 0.20 && dev <= 0.12) stageSub = "回測";           // 從高點回落≥20%又跌回均線附近 = 回測均線(轉弱測試)，非上漲
    else if (dev >= 0.02 && dev <= 0.12 && baseCount <= 1) stageSub = "2A"; // 初升：剛站上、離均線近、Base 少
    else stageSub = "2";                                                    // 正常上升段
  }

  // ── 復甦分數 (Recovery Score) — 找「跌深後重新轉強」的股票 (0–100) ──────────
  // Weinstein 的核心不是買突破，而是判斷跌深的好股是否『真的重新變強』。依他/
  // Minervini 的 Stage 1→2 轉強條件、按先後順序加權：
  //   停止創低 +20 · 平台>6週 +20 · 30週線不再下彎 +20(走平)/+10(轉上額外)
  //   · 放量突破 +20 · 中期動能轉正 +10 (RS 代理，前端可換成對大盤的真實 RS)
  const recovery = (() => {
    const c = {};
    // ① 停止創低：近 20 週的最低點已落在 ≥4 週前 (不再天天破底)
    const recentLows = lows.slice(-20);
    const minLow = Math.min(...recentLows);
    c.stoppedFalling = recentLows.length - 1 - recentLows.lastIndexOf(minLow) >= 4;
    // ② 平台 ≥6 週且仍 active
    c.base = !!(platform && platform.active && platform.weeks >= 6);
    // ③ 30 週線不再下彎 (走平或轉上)；④ 轉上額外加分
    c.maFlat = maDir === "flat" || maDir === "rising";
    c.maUp = maDir === "rising";
    // ⑤ 放量突破：平台突破 + 最近一週量 > 20 週均量 ×1.3
    const vs = volumes.filter((v) => v != null && v > 0);
    const vol20 = vs.length >= 20 ? avg(vs.slice(-20)) : (vs.length ? avg(vs) : null);
    const lastVol = volumes[n - 1];
    c.breakoutVol = !!(platform && platform.active && platform.status === "breakout"
      && lastVol != null && vol20 != null && lastVol > vol20 * 1.3);
    // ⑥ 中期動能轉正 (RS 代理)：現價同時高於 13 週前與 4 週前
    const p13 = n >= 14 ? closes[n - 14] : null;
    const p4 = n >= 5 ? closes[n - 5] : null;
    c.momentum = !!(p13 != null && p4 != null && closes[n - 1] > p13 && closes[n - 1] > p4);

    let score = 0;
    if (c.stoppedFalling) score += 20;
    if (c.base) score += 20;
    if (c.maFlat) score += 20;
    if (c.maUp) score += 10;
    if (c.breakoutVol) score += 20;
    if (c.momentum) score += 10;
    return { score, ...c };
  })();

  // ── 週線 MACD(12,26,9) — 動能轉折 (Weinstein 階段是趨勢；MACD 是動能) ─────
  let macd = null;
  if (n >= 35) { // 需 26 + 9 根
    const ema = (arr, p) => {
      const k = 2 / (p + 1);
      let e = arr[0];
      const o = [e];
      for (let i = 1; i < arr.length; i++) { e = arr[i] * k + e * (1 - k); o.push(e); }
      return o;
    };
    const e12 = ema(closes, 12), e26 = ema(closes, 26);
    const line = closes.map((_, i) => e12[i] - e26[i]);
    const sig = ema(line, 9);
    const hist = line.map((_, i) => line[i] - sig[i]);
    // 金叉/死叉：柱狀由負轉正=金叉、由正轉負=死叉 (看最近 2 週內)
    let cross = null;
    if (hist[n - 1] > 0 && hist[n - 2] <= 0) cross = "golden";
    else if (hist[n - 1] < 0 && hist[n - 2] >= 0) cross = "dead";
    else if (hist[n - 1] > 0 && hist[n - 3] <= 0) cross = "golden";
    else if (hist[n - 1] < 0 && hist[n - 3] >= 0) cross = "dead";
    macd = {
      macd: line[n - 1], signal: sig[n - 1],
      hist: hist[n - 1], histPrev: hist[n - 2],
      cross, aboveZero: line[n - 1] > 0,
    };
  }

  return {
    ma30w: maNow,
    maDir, slopePct: slope,
    above, dev, drawdown,
    stage, stageSub, weakening, pullback, bounce,
    baseCount, platform,
    recovery, macd,
    weeks: n,
  };
}

// ── Build the `var PORTFOLIO = {...}` source from feed + metadata ──────────
// Kept in sync with what app.jsx expects:
//   • grouped by market: US / JPN / TW / KOR
//   • US positions carry `costBasis` (total USD); others carry `avgCost`
//     (per-share, LOCAL currency) — compute() branches on market this way.
//   • `ticker` is the symbol without market suffix; `yahoo` is the full symbol.
//   • `broker` uses the dashboard's short names (IB / Schwab / E.SUN).
//
// The feed only covers the brokers currently enabled in the aggregator, so we
// emit a per-broker MERGE (not a blanket replace): live positions replace the
// hardcoded ones for the brokers they cover, and holdings from brokers not yet
// wired up (e.g. Schwab, E.SUN) keep their fallback values from portfolio.js.
const BROKER_MAP = {
  "Interactive Brokers": "IB",
  "Charles Schwab": "Schwab",
  "玉山證券": "E.SUN",
};

// Feed + metadata → { buckets, coveredBrokers, flagged, liveCash }.
// Split out from buildHoldingsJS so /api/signals can reproduce the exact same
// holdings the browser ends up with, without going through the emitted JS.
function buildHoldings(feed, meta) {
  const SUFFIX = { ".TWO": "TW", ".TW": "TW", ".KS": "KOR", ".T": "JPN" };
  const tickers = (meta && meta.tickers) || {};
  const defaults = (meta && meta.defaults) || { posType: "Satellite", group: "未分類" };

  const buckets = { US: [], JPN: [], TW: [], KOR: [] };
  const flagged = [];

  for (const p of feed.positions || []) {
    const sym = p.symbol || "";
    // market: symbol suffix, unless metadata pins it explicitly.
    let market = "US";
    for (const suf of Object.keys(SUFFIX)) {
      if (sym.endsWith(suf)) { market = SUFFIX[suf]; break; }
    }
    const ticker = market === "US" ? sym : sym.replace(/\.(TWO|TW|KS|T)$/, "");
    const m = tickers[ticker] || null;
    if (m && m.market) market = m.market;
    if (!buckets[market]) buckets[market] = [];

    const broker = BROKER_MAP[p.broker] || p.broker;

    const entry = {
      ticker,
      posType: (m && m.posType) || defaults.posType,
      yahoo: (m && m.yahoo) || sym, // IB symbol already matches Yahoo's suffix
      name: (m && m.name) || p.name,
      qty: p.qty,
      broker,
      group: (m && m.group) || defaults.group,
      trade: tradeOf(meta, ticker), // 長線 / 短線分帳 (lib/book.js)
    };
    // Cash equivalents (short-duration bond / box-spread ETFs such as BOXX) are
    // parked cash, not equity exposure. Tagged here so the dashboard can keep
    // them out of the stock buckets and the signal engine can skip them.
    if (m && m.assetClass) entry.assetClass = m.assetClass;
    if (p.stale) entry.stale = true; // 券商這次抓取失敗，沿用上一次的持股
    if (market === "US") {
      entry.costBasis = p.cost_basis_usd;
    } else {
      entry.avgCost = p.avg_cost_local;
    }
    if (!m) {
      entry.isNew = true; // no classification yet → flag it in the UI
      flagged.push(ticker);
    }
    buckets[market].push(entry);
  }

  // Live cash balances by short broker name, e.g. { IB: { USD: -22461.28, … } }.
  // Feed keys cash by the full broker name; map to the dashboard's short names.
  const liveCash = {};
  for (const [broker, balances] of Object.entries(feed.cash || {})) {
    liveCash[BROKER_MAP[broker] || broker] = balances;
  }

  // 回應過的券商 (含 0 持股、抓取失敗但沿用上次資料的) 都由 feed 負責，不再用 portfolio.js 的舊持股
  const coveredBrokers = FEED.coveredBrokers(feed, BROKER_MAP);
  return { buckets, coveredBrokers, flagged, liveCash, alerts: FEED.brokerAlerts(feed, BROKER_MAP) };
}

function buildHoldingsJS(feed, meta) {
  const { buckets, coveredBrokers, flagged, liveCash, alerts } = buildHoldings(feed, meta);

  const header =
    "// AUTO-GENERATED by server.js from public/data/portfolio.json + metadata.json.\n" +
    "// Do NOT hand-edit. Change holdings via the broker (re-run the aggregator);\n" +
    "// change classification in public/data/metadata.json.\n" +
    "// as_of=" + JSON.stringify(feed.as_of || "") +
    " generated_at=" + JSON.stringify(feed.generated_at || "") +
    (flagged.length ? " unclassified=" + JSON.stringify(flagged) : "") +
    "\n";

  // Merge into any pre-existing PORTFOLIO / CASH (the fallbacks from
  // portfolio.js), replacing only the brokers this feed covers.
  return (
    header +
    "(function () {\n" +
    "  var LIVE = " + JSON.stringify(buckets, null, 2) + ";\n" +
    "  var COVERED = " + JSON.stringify(coveredBrokers) + ";\n" +
    "  if (typeof PORTFOLIO === 'undefined' || !PORTFOLIO) { PORTFOLIO = LIVE; }\n" +
    "  else Object.keys(LIVE).forEach(function (mkt) {\n" +
    "    var kept = (PORTFOLIO[mkt] || []).filter(function (s) { return COVERED.indexOf(s.broker) < 0; });\n" +
    "    PORTFOLIO[mkt] = kept.concat(LIVE[mkt]);\n" +
    "  });\n" +
    "  FEED_ALERTS = " + JSON.stringify(alerts) + ";\n" +
    "  var LIVE_CASH = " + JSON.stringify(liveCash, null, 2) + ";\n" +
    "  if (typeof CASH === 'undefined' || !CASH) { CASH = LIVE_CASH; }\n" +
    "  else Object.keys(LIVE_CASH).forEach(function (broker) {\n" +
    "    CASH[broker] = LIVE_CASH[broker];\n" +
    "  });\n" +
    "})();\n"
  );
}

// ── 標的清單 (持股 + 觀察名單) — /api/signals 用 ──────────────────────────────
// 目的：讓每日推播掃到的清單跟瀏覽器上看到的完全一樣。做法就是把前端的載入順序在
// node 端重演一次 — portfolio.js 提供 fallback PORTFOLIO / WATCHLIST，再用 feed 的
// live holdings 依 broker 覆蓋 (feed 只涵蓋已接 API 的券商)。feed 讀不到時就沿用
// portfolio.js 的 fallback，推播不會因為 aggregator 沒跑成功就整批消失。
const YAHOO_SUFFIX_MARKET = { ".TWO": "TW", ".TW": "TW", ".KS": "KOR", ".KQ": "KOR", ".T": "JPN" };
function marketFromYahoo(yahoo) {
  for (const [suf, mkt] of Object.entries(YAHOO_SUFFIX_MARKET)) {
    if (yahoo.endsWith(suf)) return mkt;
  }
  return "US";
}

function localISODate(d = new Date()) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}
async function yahooSeries(symbol, range, interval) {
  const j = await proxyYahooHistory(symbol, range, interval);
  const r = j?.chart?.result?.[0];
  if (!r?.timestamp) throw new Error(`Yahoo ${symbol}: no data`);
  const q = r.indicators.quote[0];
  const out = [];
  r.timestamp.forEach((t, i) => {
    if (q.close[i] == null) return;
    out.push({ date: new Date(t * 1000).toISOString().slice(0, 10), close: q.close[i], volume: q.volume?.[i] ?? null });
  });
  return { series: out, price: r.meta?.regularMarketPrice ?? null };
}
// ── 自己加的名言 (lib/quotes.js)：data/quotes.json 只由 /api/quotes 讀寫 ──
const QUOTES_FILE = path.join(__dirname, "data", "quotes.json");
function loadQuotes() {
  try { return JSON.parse(fs.readFileSync(QUOTES_FILE, "utf8")); } catch { return { items: [] }; }
}
function saveQuotes(st) {
  fs.mkdirSync(path.dirname(QUOTES_FILE), { recursive: true });
  fs.writeFileSync(QUOTES_FILE + ".tmp", JSON.stringify(st, null, 2) + "\n");
  fs.renameSync(QUOTES_FILE + ".tmp", QUOTES_FILE);
}
// ── 🇯🇵 永住申請檢查表 (lib/residency.js)：data/residency.json 只由 /api/residency 讀寫 ──
const RESIDENCY_FILE = path.join(__dirname, "data", "residency.json");
function loadResidency() {
  try { return JSON.parse(fs.readFileSync(RESIDENCY_FILE, "utf8")); } catch { return { track: "std", items: {} }; }
}
function saveResidency(st) {
  fs.mkdirSync(path.dirname(RESIDENCY_FILE), { recursive: true });
  fs.writeFileSync(RESIDENCY_FILE + ".tmp", JSON.stringify(st, null, 2) + "\n");
  fs.renameSync(RESIDENCY_FILE + ".tmp", RESIDENCY_FILE);
}
// ── 待辦 (lib/todos.js)：data/todos.json 只由這裡讀寫；Telegram 機器人也走 /api/todos ──
const TODOS_FILE = path.join(__dirname, "data", "todos.json");
function loadTodos() {
  try { return JSON.parse(fs.readFileSync(TODOS_FILE, "utf8")); } catch { return { items: [] }; }
}
function saveTodos(st) {
  fs.mkdirSync(path.dirname(TODOS_FILE), { recursive: true });
  fs.writeFileSync(TODOS_FILE + ".tmp", JSON.stringify(st, null, 2) + "\n");
  fs.renameSync(TODOS_FILE + ".tmp", TODOS_FILE);
}
const newTodoId = () => require("crypto").randomBytes(4).toString("hex");
// 自動待辦：Schwab 授權 + 私人模組的 (交易建議 / 計分卡)。某個來源這次抓失敗 → 它原本的自動待辦照舊保留，
// 不能因為抓不到就當成「條件消失」自動打勾。
let todoSyncAt = 0;
async function syncTodos({ force = false } = {}) {
  if (!force && Date.now() - todoSyncAt < 10 * 60 * 1000) return;
  todoSyncAt = Date.now();
  const today = localISODate();
  const auto = todos.autoItems({ schwab: schwabEnabled() ? checkSchwabToken() : null, today });
  const st = loadTodos();
  const keep = (prefix) => (st.items || []).filter((x) => x.source === "auto" && x.status === "open" && x.key.startsWith(prefix))
    .map((x) => ({ key: x.key, title: x.title, due: x.due }));
  // 交易相關的自動待辦 (成立沒買的批次、計分卡) 由私人模組給；抓失敗的來源保留原本的待辦
  if (PRIV) {
    const r = await PRIV.autoTodos(today);
    auto.push(...r.items);
    for (const prefix of r.failedPrefixes) auto.push(...keep(prefix));
  }
  const next = todos.prune(todos.syncAuto(st, auto, { now: Date.now(), newId: newTodoId }), Date.now());
  if (JSON.stringify(next) !== JSON.stringify(st)) saveTodos(next);
  await sendDueReminders(today);
}

// 截止日提醒 (一週前、三天前、當天) → Telegram；只在 08:00–22:00 發，半夜到的點等早上補發。送成功才記下來
async function sendTelegramText(text) {
  const token = require("./lib/keychain").getSecret("TELEGRAM_BOT_TOKEN");
  let chat = process.env.TELEGRAM_CHAT_ID;
  if (!chat) {
    try { chat = (fs.readFileSync(path.join(__dirname, ".env"), "utf8").match(/^\s*TELEGRAM_CHAT_ID\s*=\s*["']?([^"'\s]+)/m) || [])[1]; } catch {}
  }
  if (!token || !chat) throw new Error("沒有 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID");
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram：${j.description}`);
}
async function sendDueReminders(today) {
  const h = new Date().getHours();
  if (h < 8 || h >= 22) return;
  for (const r of todos.dueReminders(loadTodos(), today)) {
    try {
      await sendTelegramText(todos.dueReminderText(r.item, r.daysLeft));
      saveTodos(todos.markReminded(loadTodos(), r.id, r.offset));
      console.log(`[todos] 提醒 ${r.item.title} (還有 ${r.daysLeft} 天)`);
    } catch (e) { console.error("[todos] 提醒失敗：", e.message); return; }
  }
}

// ── 行事曆 (lib/calendar.js)：Google 日曆「iCal 私密網址」，唯讀。網址在鑰匙圈 ──
const CALENDARS = [{ name: "個人", secret: "GCAL_ICS_PERSONAL" }, { name: "公司", secret: "GCAL_ICS_WORK" }];
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
// 快取：記憶體 + 硬碟 (data/calendar/，不進版控)。過期 (15 分鐘) 時先回舊的、背景再更新，
// 所以面板打開不用等 Google；server 重開也直接讀硬碟那份。
const icsCache = {}; // secret → { at, text }
const icsRefreshing = {}; // secret → Promise (同時只抓一次)
const ICS_DIR = path.join(__dirname, "data", "calendar");
const ICS_TTL = 15 * 60 * 1000;
async function downloadIcs(secret) {
  const url = require("./lib/keychain").getSecret(secret);
  if (!url) return null;
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`); // 不要把網址印出來 (等同密碼)
  const text = await r.text();
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("回來的不是 iCal 格式");
  icsCache[secret] = { at: Date.now(), text };
  try {
    fs.mkdirSync(ICS_DIR, { recursive: true });
    fs.writeFileSync(path.join(ICS_DIR, secret + ".ics.tmp"), text);
    fs.renameSync(path.join(ICS_DIR, secret + ".ics.tmp"), path.join(ICS_DIR, secret + ".ics"));
  } catch {}
  return text;
}
function refreshIcs(secret) {
  if (!icsRefreshing[secret]) icsRefreshing[secret] = downloadIcs(secret).finally(() => { delete icsRefreshing[secret]; });
  return icsRefreshing[secret];
}
async function fetchIcs(secret) {
  if (!icsCache[secret]) {
    try {
      const f = path.join(ICS_DIR, secret + ".ics");
      icsCache[secret] = { at: fs.statSync(f).mtimeMs, text: fs.readFileSync(f, "utf8") };
    } catch {}
  }
  const c = icsCache[secret];
  if (!c) return refreshIcs(secret); // 第一次：只能等
  if (Date.now() - c.at >= ICS_TTL) refreshIcs(secret).catch((e) => console.error(`[calendar] ${secret} 更新失敗：`, e.message));
  return c.text;
}
// fromIso = 從哪天 0 點開始 (YYYY-MM-DD，本機時區)；沒給 = 今天。日曆頁的週/月檢視會往前看
async function buildCalendar(days = 7, fromIso = null) {
  const today = localISODate();
  const from = fromIso ? Date.parse(`${fromIso}T00:00:00`) : Date.parse(new Date(new Date().setHours(0, 0, 0, 0)).toISOString());
  const to = from + days * 86400000;
  const cals = [], events = [];
  const texts = await Promise.all(CALENDARS.map((c) => fetchIcs(c.secret).then((text) => ({ text }), (error) => ({ error }))));
  for (const [i, c] of CALENDARS.entries()) {
    try {
      if (texts[i].error) throw texts[i].error;
      const text = texts[i].text;
      if (text == null) { cals.push({ name: c.name, configured: false }); continue; }
      events.push(...calendar.eventsBetween(text, from, to, { tz: LOCAL_TZ, cal: c.name }));
      cals.push({ name: c.name, configured: true, ok: true });
    } catch (e) {
      cals.push({ name: c.name, configured: true, ok: false, error: e.message });
    }
  }
  events.sort((a, b) => a.start - b.start);
  return { status: "ok", today, from: fromIso || today, tz: LOCAL_TZ, days, calendars: cals,
    events: events.map((e) => ({ ...e, day: calendar.dayKey(e, LOCAL_TZ),
      time: e.allDay ? null : calendar.hhmm(e.start, LOCAL_TZ), endTime: e.allDay ? null : calendar.hhmm(e.end, LOCAL_TZ) })) };
}

// ── 天氣 (lib/weather.js、config/weather.json)：Open-Meteo，30 分鐘快取 ──
// 位置看 Mac 系統時區 (每次重讀 /etc/localtime；Node 的 Intl 時區在啟動時就固定了)
let weatherCache = { at: 0, key: "", data: null };
function systemTz() {
  try { return fs.readlinkSync("/etc/localtime").split("zoneinfo/")[1] || null; } catch { return null; }
}
async function buildWeather() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config", "weather.json"), "utf8"));
  const tz = systemTz();
  let loc = weather.pickLocation(cfg.home, tz);
  const key = `${loc.name}|${tz}`;
  if (weatherCache.data && weatherCache.key === key && Date.now() - weatherCache.at < 30 * 60 * 1000) return weatherCache.data;
  if (loc.geocode) {
    try {
      const g = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=${encodeURIComponent(loc.geocode)}`,
        { signal: AbortSignal.timeout(15000) })).json();
      const hit = g.results?.[0];
      loc = hit ? { name: hit.name, lat: hit.latitude, lon: hit.longitude, tz, auto: true } : { ...cfg.home, auto: false };
    } catch { loc = { ...cfg.home, auto: false }; }
  }
  const r = await fetch(weather.forecastUrl(loc), { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
  const om = await r.json();
  const sum = weather.summarize(om);
  const today = sum.days[0]?.date;
  const nowHour = String(om.current?.time || "").slice(0, 13); // 當地時間 "YYYY-MM-DDTHH"
  const data = {
    status: "ok", location: loc, systemTz: tz, today, nowHour, ...sum,
    hours: (sum.hours || []).filter((h) => h.time.slice(0, 13) >= nowHour).slice(0, 48),
    rain: (sum.rain || []).filter((w) => !w.end || w.end.slice(0, 13) > nowHour).map((w) => ({ ...w, text: weather.windowText(w, today) })),
    line: weather.briefLine(sum, loc, 0), rainPct: weather.RAIN,
  };
  weatherCache = { at: Date.now(), key, data };
  return data;
}

// ── 觀察名單 — public/data/watchlist.json (前端 POST /api/watchlist 增刪) ──────
// 檔案還不存在時，從 portfolio.js 舊的 WATCHLIST 搬一次過來，之後以檔案為準。
// 讀檔失敗 (JSON 壞掉) 直接丟錯，不要默默回空陣列 — 否則下一次寫入會把名單清光。
const WATCHLIST_FILE = path.join(__dirname, "public", "data", "watchlist.json");

function saveWatchlist(list) {
  const tmp = WATCHLIST_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n");
  fs.renameSync(tmp, WATCHLIST_FILE);
}

function loadWatchlist() {
  if (fs.existsSync(WATCHLIST_FILE)) {
    const list = JSON.parse(fs.readFileSync(WATCHLIST_FILE, "utf8"));
    if (!Array.isArray(list)) throw new Error("watchlist.json 不是陣列");
    return list;
  }
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "public", "portfolio.js"), "utf8"), ctx);
  const seed = (ctx.WATCHLIST || []).map(({ ticker, yahoo, name, group, notes }) =>
    ({ ticker, yahoo, name, group: group || "", notes: notes || "" }));
  saveWatchlist(seed);
  console.log(`[watchlist] seeded ${seed.length} entries from portfolio.js → watchlist.json`);
  return seed;
}

// 試每個候選代號 (台股 .TW → .TWO)，第一個拿得到報價的就是它。
async function resolveSymbol(code, market) {
  for (const sym of watchlistLib.candidateSymbols(code, market)) {
    try {
      const meta = (await proxyYahoo(sym))?.chart?.result?.[0]?.meta;
      if (meta && typeof meta.regularMarketPrice === "number") {
        return { yahoo: sym, name: meta.longName || meta.shortName || sym };
      }
    } catch {}
  }
  throw new Error(`Yahoo 找不到 ${code} (${market})`);
}

// ── 賣出自動進觀察名單 (lib/soldwatch.js) ──────────────────────────────────
// data/holdings-snapshot.json 存上一次看到的持股；feed 更新後比對，整檔消失的部位
// 帶原分組 / 長短線 / 賣出日 / 原均價放進觀察名單。第一次執行只建立基準。
// aggregator 跑完會呼叫；loadUniverse 也會呼叫，涵蓋手動跑 main.py 的情況。
const SOLD_SNAPSHOT_FILE = path.join(__dirname, "data", "holdings-snapshot.json");

function syncSoldToWatchlist() {
  try {
    const feed = JSON.parse(fs.readFileSync(FEED_PATH, "utf8"));
    let prev = null;
    try { prev = JSON.parse(fs.readFileSync(SOLD_SNAPSHOT_FILE, "utf8")); } catch {}
    if (prev && prev.generatedAt && prev.generatedAt === feed.generated_at) return [];
    const watchlist = loadWatchlist();
    const date = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD (本機時區)
    const { adds, snapshot } = soldWatch.planWatchAdds(prev, feed, { meta: loadMetadata(), watchlist, date });
    if (adds.length) {
      let next = watchlist;
      for (const a of adds) next = watchlistLib.addEntry(next, a);
      saveWatchlist(next);
      console.log(`[watchlist] 賣出自動加入觀察名單：${adds.map((a) => a.yahoo).join(", ")}`);
    }
    fs.mkdirSync(path.dirname(SOLD_SNAPSHOT_FILE), { recursive: true });
    const tmp = SOLD_SNAPSHOT_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2) + "\n");
    fs.renameSync(tmp, SOLD_SNAPSHOT_FILE);
    return adds;
  } catch (e) {
    console.error("[watchlist] 賣出同步失敗：", e.message);
    return [];
  }
}

function loadUniverse() {
  syncSoldToWatchlist();
  const pub = path.join(__dirname, "public");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(pub, "portfolio.js"), "utf8"), ctx);
  const portfolio = ctx.PORTFOLIO || { US: [], JPN: [], TW: [], KOR: [] };
  const watchlist = loadWatchlist();

  let asOf = null, feedError = null;
  try {
    const feed = JSON.parse(fs.readFileSync(path.join(pub, "data", "portfolio.json"), "utf8"));
    const meta = JSON.parse(fs.readFileSync(path.join(pub, "data", "metadata.json"), "utf8"));
    const { buckets, coveredBrokers } = buildHoldings(feed, meta);
    asOf = feed.as_of || null;
    for (const mkt of Object.keys(buckets)) {
      const kept = (portfolio[mkt] || []).filter((s) => !coveredBrokers.includes(s.broker));
      portfolio[mkt] = kept.concat(buckets[mkt]);
    }
  } catch (e) {
    feedError = e.message;
  }

  const holdings = [];
  for (const [market, list] of Object.entries(portfolio)) {
    // 現金等價 (BOXX 這類短債/box-spread ETF) 不進技術分析 — 它們是停泊的現金，
    // 出「跌破均線該減碼」這種訊號只是雜訊。
    for (const s of list || []) {
      if (s.yahoo && s.assetClass !== "cash") holdings.push({ ...s, market, role: "hold" });
    }
  }
  // 已經持有的標的不重複當觀察標的 (否則同一檔會同時收到「進場」與「減碼」)
  const held = new Set(holdings.map((h) => h.yahoo));
  const watch = watchlist
    .filter((s) => s.yahoo && !held.has(s.yahoo))
    .map((s) => ({ ...s, market: marketFromYahoo(s.yahoo), role: "watch" }));

  return { holdings, watch, asOf, feedError };
}

// ── metadata.json 讀取 ──────────────────────────────────────────────────────
function loadMetadata() {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(__dirname, "public", "data", "metadata.json"), "utf8"),
    );
  } catch {
    return {};
  }
}

// 大盤 ETF 不吃長線 30 週線提醒 (交給市場狀態)。台股 00 開頭、日股指數 ETF、
// metadata 標成 Index ETF 的都算。
const JP_INDEX_ETF = new Set(["1475", "1306", "1348", "1321", "1489", "1478"]);
function isIndexEtf(meta, ticker) {
  const t = (meta.tickers || {})[ticker] || {};
  return t.group === "Index ETF" || /^00\d{2}/.test(ticker) || JP_INDEX_ETF.has(ticker);
}

// ── 單檔技術分析 — /api/history 與 /api/signals 共用 ──────────────────────────
// 抽成共用函式的理由：Telegram 推播與儀表板必須吃到同一份判定，任何一邊自己
// 重算一套，遲早會出現「畫面說可以買、推播說該賣」。role 決定要不要出賣訊
// ("hold" 持股 = 買賣都報；"watch" 觀察名單 = 只報買點)。
async function analyzeSymbol(sym, range, interval, wantWeekly, role, wantOhlc = false) {
  const data = await proxyYahooHistory(sym, range, interval);
  const result = data?.chart?.result?.[0];
  const rawCloses = result?.indicators?.quote?.[0]?.close || [];
  const rawVolumes = result?.indicators?.quote?.[0]?.volume || [];
  const rawHighs = result?.indicators?.quote?.[0]?.high || [];
  const rawLows = result?.indicators?.quote?.[0]?.low || [];
  const rawTimestamps = result?.timestamp || [];

  // Build valid rows (skip bars with no close)
  const valid = [], validVol = [], validHigh = [], validLow = [], timestamps = [];
  for (let i = 0; i < rawCloses.length; i++) {
    if (rawCloses[i] != null) {
      valid.push(rawCloses[i]);
      validVol.push(rawVolumes[i] ?? null);
      // Fall back to close when intraday high/low is missing.
      validHigh.push(rawHighs[i] ?? rawCloses[i]);
      validLow.push(rawLows[i] ?? rawCloses[i]);
      timestamps.push(rawTimestamps[i] ?? null);
    }
  }
  const n = valid.length;

  // YTD base = last close of the prior year (lib/ytd.js). The old "first bar of
  // this year in the window" turned a 6mo window into a fake YTD from May.
  const ytdStartPrice = ytdBase(timestamps, valid, new Date().getUTCFullYear(), {
    rangeStartsAtYear: range === "ytd",
  });

  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const ma5   = n >= 5  ? avg(valid.slice(-5))  : null;
  const ma20  = n >= 20 ? avg(valid.slice(-20)) : null;
  const ma25  = n >= 25 ? avg(valid.slice(-25)) : null;
  const ma60  = n >= 60 ? avg(valid.slice(-60)) : null;
  // MA20 as of 5 trading days ago (to detect MA20 direction)
  const ma20prev = n >= 25 ? avg(valid.slice(-25, -5)) : null;

  // ── Volume averages (for 量縮 / 放量 detection) ───────────────────────
  // avgPos ignores null/0 entries so holidays or missing bars don't skew it.
  const avgPos = (arr) => {
    const f = arr.filter((v) => v != null && v > 0);
    return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
  };
  const volMA5  = avgPos(validVol.slice(-5));
  const volMA20 = avgPos(validVol.slice(-20));
  const latestVol = n > 0 ? validVol[n - 1] : null;

  // ── 站回 / 站不回 status vs MA20 / MA60 over a recent window ──────────
  // Scan the last `lookback` trading days, recomputing the MA each day:
  //   "above"     = price stayed above the line the whole window (站穩)
  //   "reclaimed" = dipped below in window but now back above (剛站回)
  //   "failed"    = traded above in window but now sits below (站不回去)
  //   "below"     = cleanly below the line the whole window (跌破)
  const reclaimStatus = (period, lookback) => {
    if (n < period + 1) return null;
    const maxBack = Math.min(lookback, n - period);
    let everAbove = false, everBelow = false;
    for (let k = 0; k < maxBack; k++) {
      const ma = avg(valid.slice(n - k - period, n - k));
      if (valid[n - 1 - k] >= ma) everAbove = true;
      else everBelow = true;
    }
    const nowAbove = valid[n - 1] >= avg(valid.slice(-period));
    if (nowAbove) return everBelow ? "reclaimed" : "above";
    return everAbove ? "failed" : "below";
  };
  const reclaim20 = reclaimStatus(20, 10);
  const reclaim60 = reclaimStatus(60, 15);

  // ── 布林通道 Bollinger Bands (20, 2σ) — 超買/超賣位置 + 收口/張口 ───────
  // 中軌 = MA20，上下軌 = 中軌 ± 2×母體標準差。%B 描述現價在通道的位置
  // (>1 破上軌、<0 破下軌)；帶寬(bandwidth)=(上-下)/中，衡量波動大小。
  // squeeze 判斷用近 6 個月的帶寬分位：帶寬接近區間最窄 = 收口(變盤前兆)，
  // 接近最寬 = 張口(波動噴發)。趨勢感知的解讀留給前端(結合 MA/結構)。
  let bollinger = null;
  if (n >= 20) {
    const BB_PERIOD = 20, BB_MULT = 2;
    // 母體標準差 (÷N)，這是布林通道的慣用定義
    const stdOf = (arr, mean) =>
      Math.sqrt(arr.reduce((s, v) => s + (v - mean) * (v - mean), 0) / arr.length);
    const bwAt = (end) => {
      // end = exclusive index; 需 end >= BB_PERIOD
      const win = valid.slice(end - BB_PERIOD, end);
      const m = avg(win);
      if (m === 0) return null;
      return (2 * BB_MULT * stdOf(win, m)) / m; // = (upper-lower)/mid
    };
    const mid = ma20;                          // = avg(last 20)
    const std = stdOf(valid.slice(-BB_PERIOD), mid);
    const upper = mid + BB_MULT * std;
    const lower = mid - BB_MULT * std;
    const price = valid[n - 1];
    const width = upper - lower;
    const percentB = width > 0 ? (price - lower) / width : 0.5;
    const bandwidth = mid !== 0 ? width / mid : null;

    // 帶寬分位 (近 ~126 交易日)：現值落在 [min,max] 的哪個位置
    let squeeze = null;
    const bwWindow = Math.min(126, n - BB_PERIOD);
    if (bwWindow >= 20 && bandwidth != null) {
      const bws = [];
      for (let e = n - bwWindow; e <= n; e++) {
        const b = bwAt(e);
        if (b != null) bws.push(b);
      }
      if (bws.length >= 10) {
        const bwMin = Math.min(...bws), bwMax = Math.max(...bws);
        const range = bwMax - bwMin;
        const pctile = range > 0 ? (bandwidth - bwMin) / range : 0.5;
        // <=15% 分位且接近最窄 = 收口；>=85% = 張口
        let state = "normal";
        if (pctile <= 0.15) state = "squeeze";
        else if (pctile >= 0.85) state = "expansion";
        squeeze = { state, pctile, bwMin, bwMax };
      }
    }
    bollinger = { upper, mid, lower, percentB, bandwidth, squeeze };
  }

  const ytdReturn = ytdStartPrice != null && n > 0
    ? (valid[n - 1] - ytdStartPrice) / ytdStartPrice
    : null;

  // HH/HL swing structure. k=3 pivots on daily bars → catches swing
  // turning points without reacting to single-day noise.
  const structure = n >= 10
    ? computeStructure(validHigh, validLow, valid, timestamps, valid[n - 1], 3)
    : null;

  // ── Weinstein 四階段 (30週均線) — 需要獨立一組 2y 週線 bars ──────────
  let weinstein = null;
  if (wantWeekly) {
    try {
      const wData = await proxyYahooHistory(sym, "2y", "1wk");
      const wr = wData?.chart?.result?.[0];
      const wCloseRaw = wr?.indicators?.quote?.[0]?.close || [];
      const wVolRaw = wr?.indicators?.quote?.[0]?.volume || [];
      const wHighRaw = wr?.indicators?.quote?.[0]?.high || [];
      const wLowRaw = wr?.indicators?.quote?.[0]?.low || [];
      const wTsRaw = wr?.timestamp || [];
      const wC = [], wV = [], wH = [], wL = [], wT = [];
      for (let i = 0; i < wCloseRaw.length; i++) {
        if (wCloseRaw[i] != null) {
          wC.push(wCloseRaw[i]);
          wV.push(wVolRaw[i] ?? null);
          wH.push(wHighRaw[i] ?? wCloseRaw[i]);
          wL.push(wLowRaw[i] ?? wCloseRaw[i]);
          wT.push(wTsRaw[i] ?? null);
        }
      }
      weinstein = computeWeinstein(wC, wH, wL, wV, wT);
    } catch (e) {
      weinstein = null;
    }
  }

  // ── 日線斜率 + 波段買賣訊號 ──────────────────────────────────────────
  // 訊號在 server 端算 (與 structure/weinstein 一致)，讓儀表板與 Telegram
  // 推播吃到的是同一份判定，不會出現「畫面說買、推播說賣」。
  const slope = n >= 40 ? computeSlope(valid) : null;
  const swingSignals = slope
    ? getSwingSignals({
        slope, structure, weinstein,
        price: valid[n - 1], ma20, ma60, reclaim20,
        role,
      })
    : [];

  return {
    // 日線 OHLC 原始序列 — 只有 /api/stops 會要 (要算 ATR / Chandelier)。
    // 預設不附，免得 /api/history 每檔多吐幾百筆數字給瀏覽器。
    ohlc: wantOhlc ? { highs: validHigh, lows: validLow, closes: valid, volumes: validVol } : undefined,
    prices: valid.slice(-5),
    ma5, ma20, ma25, ma60, ma20prev,
    volMA5, volMA20, latestVol,
    reclaim20, reclaim60,
    structure,
    bollinger,
    weinstein,
    slope,
    swingSignals,
    // 觀察名單專用：把上面的訊號收斂成一個進場結論 + 停損/壓力參考 (lib/watchlist.js)
    // 兩種都算 — 前端依該檔標的長短線挑一個，切換時不用重抓
    entry: role === "watch"
      ? watchlistLib.entryVerdict({ price: valid[n - 1], ma20, weinstein, structure, swingSignals })
      : undefined,
    entryLeft: role === "watch"
      ? watchlistLib.leftVerdict({ price: valid[n - 1], weinstein, bollinger })
      : undefined,
    currentPrice: n > 0 ? valid[n - 1] : null,
    ytdReturn,
    ytdStartPrice,
    price20dAgo:  n >= 21  ? valid[n - 21]  : null,
    price60dAgo:  n >= 61  ? valid[n - 61]  : null,
    price120dAgo: n >= 121 ? valid[n - 121] : null,
  };
}

// 併發跑一批 symbol；單檔失敗只記該檔的 error，不影響其他檔。
async function analyzeSymbols(symbols, { range, interval, wantWeekly, roles = {}, concurrency = 5, wantOhlc = false }) {
  const results = {};
  let idx = 0;
  async function worker() {
    while (idx < symbols.length) {
      const sym = symbols[idx++];
      try {
        results[sym] = await analyzeSymbol(sym, range, interval, wantWeekly, roles[sym] || "hold", wantOhlc);
      } catch (e) {
        results[sym] = { error: e.message };
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, symbols.length) }, () => worker()),
  );
  return results;
}

const httpGuard = require("./lib/http-guard");
// 私人模組 (交易建議 / 長線計分卡 / 停損)：private/server.js，開源版沒有 → null (lib/private.js)
const PRIV = (() => {
  const register = require("./lib/private").load("server.js");
  return register ? register({ ROOT: __dirname, PORT, localISODate, yahooSeries, loadMetadata, isIndexEtf,
    analyzeSymbols, loadUniverse, readJsonBody, isLocalWriter }) : null;
})();
const server = http.createServer(async (req, res) => {
  // 只接受 Host = localhost / 127.0.0.1 (擋 DNS rebinding)。不送 CORS 標頭：面板同源、背景程式用 Node 直接連，
  // 之前的 Access-Control-Allow-Origin: * 會讓任何網站都能讀持股、郵件、行事曆 (lib/http-guard.js)
  if (!httpGuard.allowedHost(req.headers.host, PORT)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end("forbidden host");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // API endpoint: /api/net-worth-snapshot
  // The dashboard computes Total Assets with live Yahoo prices. Persist that
  // exact displayed value so the history chart matches what the user sees.
  if (req.url === "/api/net-worth-snapshot" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const result = upsertNetWorthSnapshot(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", ...result }));
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "error", error: e.message }));
    }
    return;
  }

  // API endpoint: POST /api/trade {ticker, trade} — 面板上切換長線 / 短線
  // 唯一會改寫 metadata.json 的接口，只改 trade 一個欄位 (lib/book.js setTrade)。
  // 門禁見 isLocalWriter：本機 + 同源；另外強制 application/json，讓跨站請求
  // 一定得先過 preflight。讀檔失敗就不寫 — 絕不拿空物件蓋掉手寫的分類。
  if (req.url === "/api/trade" && req.method === "POST") {
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
      return reply(403, { status: "error", error: "only the local dashboard may change metadata" });
    }
    if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
      return reply(415, { status: "error", error: "Content-Type must be application/json" });
    }
    try {
      const { ticker, trade } = await readJsonBody(req, 4096);
      const file = path.join(__dirname, "public", "data", "metadata.json");
      const meta = JSON.parse(fs.readFileSync(file, "utf8"));
      const next = setTrade(meta, String(ticker || ""), trade);
      const tmp = file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n");
      fs.renameSync(tmp, file);
      console.log(`[trade] ${ticker} → ${trade}`);
      return reply(200, { status: "ok", ticker, trade: tradeOf(next, ticker) });
    } catch (e) {
      return reply(400, { status: "error", error: e.message });
    }
  }

  // ── 觀察名單 ──
  // GET  /api/watchlist                       → 目前名單
  // POST /api/watchlist {action:"add", code, market, group?, notes?, trade?}
  //                     {action:"remove", yahoo}
  //                     {action:"update", yahoo, group?, notes?, trade?}
  // 門禁同 /api/trade：本機 + 同源 + application/json。
  if (req.url === "/api/watchlist" && req.method === "GET") {
    try {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(loadWatchlist()));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "error", error: e.message }));
    }
    return;
  }
  if (req.url === "/api/watchlist" && req.method === "POST") {
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
      return reply(403, { status: "error", error: "only the local dashboard may change the watchlist" });
    }
    if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
      return reply(415, { status: "error", error: "Content-Type must be application/json" });
    }
    try {
      const body = await readJsonBody(req, 4096);
      const list = loadWatchlist();
      let next, added = null;
      if (body.action === "add") {
        const { yahoo, name } = await resolveSymbol(body.code, body.market);
        next = watchlistLib.addEntry(list, { yahoo, name, group: body.group, notes: body.notes, trade: body.trade || "swing" });
        added = next[next.length - 1];
      } else if (body.action === "remove") {
        next = watchlistLib.removeEntry(list, body.yahoo);
      } else if (body.action === "update") {
        next = watchlistLib.updateEntry(list, body.yahoo, body);
      } else {
        throw new Error("action 必須是 add / remove / update");
      }
      saveWatchlist(next);
      console.log(`[watchlist] ${body.action} ${added ? added.yahoo : body.yahoo}`);
      return reply(200, { status: "ok", list: next, added });
    } catch (e) {
      return reply(400, { status: "error", error: e.message });
    }
  }

  // ── 私人模組 (交易建議 / 長線計分卡 / 停損；private/server.js，公開版沒有) ──
  if (PRIV && (await PRIV.handle(req, res))) return;

  // ── 郵件 ──
  // GET  /api/mail → scripts/mail-watch.js 的分級結果 (14 天，只有摘要、沒有內文) + 已處理標記
  // POST /api/mail {action:"done"|"undo", id}   已處理存 data/mail/handled.json (只有這裡寫；門禁同 /api/trade)
  if (req.url.split("?")[0] === "/api/mail") {
    const mailLib = require("./lib/mail");
    const dir = path.join(__dirname, "data", "mail");
    const read = (f, def) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { return def; } };
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    const view = () => {
      const st = read("state.json", { items: [] });
      const handled = read("handled.json", {});
      const items = (st.items || []).slice().sort((a, b) => b.date - a.date)
        .map((x) => ({ ...x, link: mailLib.gmailLink(x.thrid), handled: mailLib.handledAt(x, handled) }));
      return { status: "ok", items, days: mailLib.byDay(items), lastRunAt: Math.max(0, ...items.map((x) => x.at || 0)) || null };
    };
    if (req.method === "GET") return reply(200, view());
    if (req.method === "POST") {
      if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
        return reply(403, { status: "error", error: "only the local dashboard may change mail" });
      }
      if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return reply(415, { status: "error", error: "Content-Type must be application/json" });
      }
      try {
        const body = await readJsonBody(req, 2048);
        if (body.action !== "done" && body.action !== "undo") throw new Error("action 必須是 done / undo");
        const items = read("state.json", { items: [] }).items || [];
        const id = String(body.id || "");
        if (!items.some((x) => x.id === id)) throw new Error("找不到這封信");
        const h = mailLib.pruneHandled(mailLib.setHandled(read("handled.json", {}), id, body.action === "done", Date.now()), items);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "handled.json.tmp"), JSON.stringify(h));
        fs.renameSync(path.join(dir, "handled.json.tmp"), path.join(dir, "handled.json"));
        return reply(200, view());
      } catch (e) {
        return reply(400, { status: "error", error: e.message });
      }
    }
  }

  // ── 音樂 ── GET /api/music/search?q=  (面板 🎵 播放器找單曲；抓 YouTube 搜尋頁，不用 API key，10 分鐘快取)
  if (req.url.split("?")[0] === "/api/music/search" && req.method === "GET") {
    const q = String(new URL(req.url, "http://localhost").searchParams.get("q") || "").trim().slice(0, 100);
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    if (!q) return reply(400, { status: "error", error: "請輸入要搜尋的歌" });
    const hit = musicSearchCache.get(q);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return reply(200, { status: "ok", items: hit.items });
    try {
      const r = await fetch(youtube.searchUrl(q), {
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "Accept-Language": "zh-TW,zh;q=0.9" },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`YouTube HTTP ${r.status}`);
      const items = youtube.parseSearch(await r.text());
      if (musicSearchCache.size > 200) musicSearchCache.clear();
      musicSearchCache.set(q, { at: Date.now(), items });
      return reply(200, { status: "ok", items });
    } catch (e) {
      return reply(502, { status: "error", error: e.message });
    }
  }

  // ── 音樂：我的最愛 + 💿 專輯 ── GET /api/music/favorites → { favorites, albums }
  // POST {action:"add", video} / {action:"remove"|"move", id, dir?}
  //      {action:"addAlbum", name, year?, playlistId}  (server 讀 YouTube 播放清單頁抓曲目，存起來)
  //      {action:"removeAlbum"|"moveAlbum", name, dir?}
  // 存 data/music.json (只有這裡寫；門禁同 /api/trade)
  if (req.url.split("?")[0] === "/api/music/favorites") {
    const f = path.join(__dirname, "data", "music.json");
    const load = () => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return { favorites: [] }; } };
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    const view = (st) => ({ status: "ok", favorites: st.favorites || [], albums: st.albums || [] });
    if (req.method === "GET") return reply(200, view(load()));
    if (req.method === "POST") {
      if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
        return reply(403, { status: "error", error: "only the local dashboard may change music" });
      }
      if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return reply(415, { status: "error", error: "Content-Type must be application/json" });
      }
      try {
        const body = await readJsonBody(req, 4096);
        let st = load();
        if (/Album$/.test(body.action || "")) {
          if (body.action === "addAlbum") {
            if (!/^[\w-]{10,64}$/.test(String(body.playlistId || ""))) throw new Error("播放清單 id 不對");
            const r = await fetch(youtube.playlistUrl(body.playlistId), {
              headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "Accept-Language": "zh-TW,zh;q=0.9" },
              signal: AbortSignal.timeout(20000),
            });
            body.tracks = youtube.parsePlaylist(await r.text()).map((t) => ({ ...t, title: music.cleanTrackTitle(t.title) }));
          }
          st = { ...st, albums: music.applyAlbum(st.albums, body) };
        } else {
          st = { ...st, favorites: music.apply(st.favorites, body) };
        }
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f + ".tmp", JSON.stringify(st, null, 1));
        fs.renameSync(f + ".tmp", f);
        return reply(200, view(st));
      } catch (e) {
        return reply(400, { status: "error", error: e.message });
      }
    }
  }

  // ── 天氣 ── GET /api/weather
  if (req.url.split("?")[0] === "/api/weather" && req.method === "GET") {
    try {
      const out = await buildWeather();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(502, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ status: "error", error: e.message }));
    }
  }

  // ── 行事曆 ── GET /api/calendar[?days=7][&from=YYYY-MM-DD] (1–42 天，從 from (預設今天) 0 點起)
  if (req.url.split("?")[0] === "/api/calendar" && req.method === "GET") {
    const days = Math.min(42, Math.max(1, Number((req.url.match(/[?&]days=(\d+)/) || [])[1]) || 7));
    const fromIso = (req.url.match(/[?&]from=(\d{4}-\d{2}-\d{2})(?:&|$)/) || [])[1] || null;
    try {
      const out = await buildCalendar(days, fromIso);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(502, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ status: "error", error: e.message }));
    }
  }

  // ── 待辦 ──
  // GET  /api/todos[?sync=1]  → { today, items }   (順便同步自動待辦，10 分鐘最多一次；sync=1 強制)
  // POST /api/todos {action:"add", text, list?} (開頭可帶分類 / 日期：生活 明天 / 週五 / 12/4；list = 預設分類) · {action:"done"|"reopen", id}
  //                 · {action:"snooze", id, days?} · {action:"edit", id, title?, due?, list?}
  //                 · {action:"progress", id, progress: "todo"|"doing"}   (門禁同 /api/trade)
  if (req.url.split("?")[0] === "/api/todos") {
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    const view = () => ({ status: "ok", today: localISODate(), items: loadTodos().items || [] });
    if (req.method === "GET") {
      try { await syncTodos({ force: /[?&]sync=1/.test(req.url) }); }
      catch (e) { console.error("[todos] 自動待辦同步失敗：", e.message); }
      return reply(200, view());
    }
    if (req.method === "POST") {
      if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
        return reply(403, { status: "error", error: "only the local dashboard may change todos" });
      }
      if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return reply(415, { status: "error", error: "Content-Type must be application/json" });
      }
      try {
        const body = await readJsonBody(req, 4096);
        const today = localISODate();
        let st = loadTodos();
        let added = null;
        if (body.action === "add") {
          const t = todos.parseTodo(body.text, today, body.list);
          st = todos.add(st, t, { now: Date.now(), newId: newTodoId });
          added = st.items[st.items.length - 1];
        } else if (body.action === "done") st = todos.complete(st, String(body.id), Date.now());
        else if (body.action === "reopen") st = todos.reopen(st, String(body.id));
        else if (body.action === "progress") st = todos.setProgress(st, String(body.id), body.progress);
        else if (body.action === "edit") st = todos.edit(st, String(body.id), { title: body.title, due: body.due, list: body.list });
        else if (body.action === "snooze") st = todos.snooze(st, String(body.id), today, Math.min(30, Math.max(1, Number(body.days) || 1)));
        else throw new Error("action 必須是 add / done / reopen / snooze / edit / progress");
        saveTodos(st);
        console.log(`[todos] ${body.action} ${added ? added.title : body.id}`);
        return reply(200, { ...view(), added });
      } catch (e) {
        return reply(400, { status: "error", error: e.message });
      }
    }
  }

  // GET  /api/quotes → { items } 自己加的名言 (內建的在 public/quotes.js)
  // POST /api/quotes {action:"add", text, by?} · {action:"remove", id} 自己加的
  //                  · {action:"hide", key} 內建的 (key = 中文原文) · {action:"restore"} 內建的全部復原   (門禁同 /api/todos)
  if (req.url.split("?")[0] === "/api/quotes") {
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    const view = (st) => ({ status: "ok", items: quotesLib.items(st), hidden: quotesLib.hidden(st) });
    if (req.method === "GET") return reply(200, view(loadQuotes()));
    if (req.method === "POST") {
      if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
        return reply(403, { status: "error", error: "only the local dashboard may change quotes" });
      }
      if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return reply(415, { status: "error", error: "Content-Type must be application/json" });
      }
      try {
        const body = await readJsonBody(req, 4096);
        let st = loadQuotes();
        if (body.action === "add") st = quotesLib.add(st, { text: body.text, by: body.by }, { now: Date.now(), newId: newTodoId });
        else if (body.action === "remove") st = quotesLib.remove(st, String(body.id));
        else if (body.action === "hide") st = quotesLib.hide(st, body.key);
        else if (body.action === "restore") st = quotesLib.restoreAll(st);
        else throw new Error("action 必須是 add / remove / hide / restore");
        saveQuotes(st);
        return reply(200, view(st));
      } catch (e) {
        return reply(400, { status: "error", error: e.message });
      }
    }
  }

  // GET  /api/residency → { track, items } 永住申請檢查表 (文件清單在 public/residency.js)
  // POST /api/residency {action:"track", track} · {action:"update", id, done?, date?, note?}   (門禁同 /api/todos)
  if (req.url.split("?")[0] === "/api/residency") {
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    const view = (st) => ({ status: "ok", track: st.track || "std", items: st.items || {} });
    if (req.method === "GET") return reply(200, view(loadResidency()));
    if (req.method === "POST") {
      if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
        return reply(403, { status: "error", error: "only the local dashboard may change the checklist" });
      }
      if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return reply(415, { status: "error", error: "Content-Type must be application/json" });
      }
      try {
        const body = await readJsonBody(req, 4096);
        let st = loadResidency();
        if (body.action === "track") st = residencyLib.setTrack(st, body.track);
        else if (body.action === "update") st = residencyLib.update(st, { id: String(body.id), done: body.done, date: body.date, note: body.note }, RESIDENCY_DOCS);
        else throw new Error("action 必須是 track / update");
        saveResidency(st);
        return reply(200, view(st));
      } catch (e) {
        return reply(400, { status: "error", error: e.message });
      }
    }
  }

  // ── 家庭支出 (信用卡明細) ──
  // GET  /api/spending                                  → 交易 + 各月分類彙總
  // POST /api/spending {action:"import", source, data}  data = 帳單 PDF 或明細 CSV 的 base64 (PDF 自動認銀行)
  //                    {action:"rule", merchant, category}   這家店以後都歸這類 (使用者規則)
  //                    {action:"override", id, category|null} 只改這一筆
  //                    {action:"exclude", id, excluded}       不算進支出 (例如代墊、轉帳)
  //                    {action:"addTrip", name, from, to} / {action:"removeTrip", id}  國內旅行期間 → 算旅遊
  //                    {action:"classify"}                    未分類的再丟 Haiku 一次
  // 門禁同 /api/trade：本機 + 同源 + application/json。資料在 data/spending/ (不進版控)。
  if (req.url.split("?")[0] === "/api/spending") {
    const reply = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    if (req.method === "GET") {
      try { return reply(200, spendingStore.view(spendingStore.load())); }
      catch (e) { return reply(500, { status: "error", error: e.message }); }
    }
    if (req.method === "POST") {
      if (!isLocalWriter({ remoteAddress: req.socket.remoteAddress, origin: req.headers.origin, port: PORT })) {
        return reply(403, { status: "error", error: "only the local dashboard may change spending" });
      }
      if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return reply(415, { status: "error", error: "Content-Type must be application/json" });
      }
      try {
        const body = await readJsonBody(req, 64 * 1024);
        const state = spendingStore.load();
        const extra = {};
        const findTx = (id) => {
          const t = state.txs.find((x) => x.id === id);
          if (!t) throw new Error("找不到這筆交易");
          return t;
        };
        if (body.action === "rule") {
          state.rules = spendingLib.setRule(state.rules, String(body.merchant || ""), body.category, "user");
          spendingStore.saveRules(state.rules);
        } else if (body.action === "override") {
          const t = findTx(body.id);
          if (body.category == null && t.source === "manual") throw new Error("手動記帳一定要有分類");
          if (body.category == null) delete t.override;
          else if (spendingLib.CATEGORIES.includes(body.category)) t.override = body.category;
          else throw new Error(`不認得的分類：${JSON.stringify(body.category)}`);
          spendingStore.saveTxs(state.txs);
        } else if (body.action === "exclude") {
          const t = findTx(body.id);
          if (body.excluded) t.excluded = true; else delete t.excluded;
          spendingStore.saveTxs(state.txs);
        } else if (body.action === "addTrip") {
          state.trips = spendingLib.addTrip(state.trips, body);
          spendingStore.saveTrips(state.trips);
        } else if (body.action === "removeTrip") {
          state.trips = spendingLib.removeTrip(state.trips, String(body.id || ""));
          spendingStore.saveTrips(state.trips);
        } else if (body.action === "saveManual") {
          // 現金 / 轉帳：{ id?, date, desc, amount, currency, category, method }
          const { id, date, desc, amount, currency, category, method } = body;
          Object.assign(state, await spendingStore.saveManual(state, { id, date, desc, amount, currency, category, method }));
        } else if (body.action === "removeManual") {
          Object.assign(state, spendingStore.removeManual(state, String(body.id || "")));
        } else if (body.action === "classify") {
          const llm = await spendingStore.autoClassify(state);
          state.rules = llm.rules;
          Object.assign(extra, { classified: llm.classified, llmError: llm.error });
        } else {
          throw new Error("action 必須是 rule / override / exclude / addTrip / removeTrip / saveManual / removeManual / classify");
        }
        return reply(200, spendingStore.view(state, extra));
      } catch (e) {
        return reply(400, { status: "error", error: e.message });
      }
    }
  }

  // 前端的 WATCHLIST 全域變數 — 蓋掉 portfolio.js 裡的舊名單 (index.html 依序載入)
  if (req.url === "/watchlist.js") {
    res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
    try {
      res.end("// AUTO-GENERATED from public/data/watchlist.json — 在儀表板上增刪\nWATCHLIST = " +
        JSON.stringify(loadWatchlist(), null, 2) + ";\n");
    } catch (e) {
      console.warn("watchlist.js: using portfolio.js fallback —", e.message);
      res.end("/* watchlist.json unavailable (" + String(e.message).replace(/\*\//g, "") + "); using portfolio.js WATCHLIST */\n");
    }
    return;
  }

  // API endpoint: /api/quote?symbol=GOOG
  if (req.url.startsWith("/api/quote")) {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const symbol = url.searchParams.get("symbol");
    if (!symbol) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "missing symbol param" }));
    }
    try {
      const data = await proxyYahoo(symbol);
      const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
      const currency = data?.chart?.result?.[0]?.meta?.currency;
      const name = data?.chart?.result?.[0]?.meta?.shortName || symbol;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ symbol, price, currency, name }));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ symbol, error: e.message }));
    }
    return;
  }

  // API endpoint: /api/batch?symbols=GOOG,TSLA,6857.T
  if (req.url.startsWith("/api/batch")) {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const symbols = (url.searchParams.get("symbols") || "")
      .split(",")
      .filter(Boolean);
    if (symbols.length === 0) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "missing symbols param" }));
    }

    const results = {};
    const concurrency = 6;
    let idx = 0;

    async function worker() {
      while (idx < symbols.length) {
        const sym = symbols[idx++];
        try {
          const data = await proxyYahoo(sym);
          const meta = data?.chart?.result?.[0]?.meta;
          const price = meta?.regularMarketPrice;
          const currency = meta?.currency;
          const previousClose =
            meta?.regularMarketPreviousClose ?? meta?.chartPreviousClose;
          results[sym] = { price, currency, previousClose };
        } catch (e) {
          results[sym] = { error: e.message };
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, symbols.length) }, () =>
        worker(),
      ),
    );
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(results));
    return;
  }

  // API endpoint: /api/history?symbols=TSLA,^GSPC&range=ytd&interval=1d
  // Returns closing prices, MA25, and YTD return for each symbol.
  if (req.url.startsWith("/api/history")) {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const symbols = (url.searchParams.get("symbols") || "")
      .split(",")
      .filter(Boolean);
    const range = url.searchParams.get("range") || "3mo";
    const interval = url.searchParams.get("interval") || "1d";
    // weekly=1 → also fetch 2y weekly bars for Weinstein 四階段 (30-week MA) analysis
    const wantWeekly = url.searchParams.get("weekly") === "1";
    // watch=A,B → these symbols are watchlist (not held), so only buy signals are
    // emitted for them. Anything not listed defaults to "hold".
    const roles = {};
    for (const s of (url.searchParams.get("watch") || "").split(",").filter(Boolean)) {
      roles[s] = "watch";
    }

    if (symbols.length === 0) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "missing symbols param" }));
    }

    const results = await analyzeSymbols(symbols, { range, interval, wantWeekly, roles });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(results));
    return;
  }

  // ── 每日波段訊號 — 持股 + 觀察名單掃一遍，只回「有訊號」的標的 ──────────────
  // scripts/daily-alert.js 每天早上打這支，把「新出現」的訊號推到 Telegram；
  // 想手動對照就直接開 http://localhost:3456/api/signals。
  //   ?range=1y     日線取樣長度 (MA60 斜率需 ~99 根，1y 有充裕餘裕)
  //   ?level=warn   最低嚴重度 warn|action|strong (預設 warn = 全報)
  //   ?weekly=0     關掉週線 30MA 大環境濾鏡 (預設開，會多打一次 Yahoo)
  if (req.url.startsWith("/api/signals")) {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const range = url.searchParams.get("range") || "1y";
    const minLevel = url.searchParams.get("level") || "warn";
    const wantWeekly = url.searchParams.get("weekly") !== "0";
    const LEVEL_RANK = { warn: 0, action: 1, strong: 2 };
    const floor = LEVEL_RANK[minLevel] ?? 0;

    try {
      const { holdings, watch, asOf, feedError } = loadUniverse();
      const meta = {}; // yahoo → 標的基本資料 (名稱/族群/持有目的/角色)
      const roles = {};
      for (const s of [...holdings, ...watch]) {
        if (meta[s.yahoo]) continue; // 同一檔跨券商重複持有 → 只算一次
        meta[s.yahoo] = s;
        roles[s.yahoo] = s.role;
      }
      const symbols = Object.keys(meta);

      const results = await analyzeSymbols(symbols, {
        range, interval: "1d", wantWeekly, roles, concurrency: 5,
      });

      const alerts = [];
      const errors = {};
      for (const sym of symbols) {
        const r = results[sym];
        if (!r || r.error) {
          if (r?.error) errors[sym] = r.error;
          continue;
        }
        const signals = (r.swingSignals || []).filter(
          (s) => (LEVEL_RANK[s.level] ?? 0) >= floor,
        );
        if (!signals.length) continue;
        const s = meta[sym];
        alerts.push({
          symbol: sym,
          ticker: s.ticker || sym,
          name: s.name || sym,
          market: s.market,
          group: s.group || null,
          posType: s.posType || null,
          role: s.role,
          notes: s.notes || null,
          price: r.currentPrice,
          ma20: r.ma20,
          ma60: r.ma60,
          dev20: r.ma20 ? (r.currentPrice - r.ma20) / r.ma20 : null,
          dev60: r.ma60 ? (r.currentPrice - r.ma60) / r.ma60 : null,
          slope: r.slope,
          structure: r.structure
            ? { state: r.structure.state, breakStatus: r.structure.breakStatus,
                lastSwingLow: r.structure.lastSwingLow }
            : null,
          stage: r.weinstein ? r.weinstein.stage : null,
          stageSub: r.weinstein ? r.weinstein.stageSub : null,
          signals,
          top: signals[0], // 已按嚴重度排序 (賣訊優先)，第一個就是頭條
        });
      }
      // 輸出排序：賣>減>買，同側再按嚴重度 — 早上打開先看到該處理的
      const SIDE_RANK = { sell: 0, trim: 1, buy: 2 };
      alerts.sort((a, b) =>
        (SIDE_RANK[a.top.side] - SIDE_RANK[b.top.side]) ||
        (LEVEL_RANK[b.top.level] - LEVEL_RANK[a.top.level]),
      );

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        generatedAt: new Date().toISOString(),
        asOf,
        feedError,
        scanned: symbols.length,
        holdings: holdings.length,
        watch: watch.length,
        matched: alerts.length,
        alerts,
        errors,
      }));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // ── Trigger an aggregator refresh (called by the dashboard on page open) ──
  if (req.url === "/api/refresh") {
    res.writeHead(200, { "Content-Type": "application/json" });
    // Check Schwab token health on every page open (independent of the data
    // throttle below) so an expiry that happens while the server is up still
    // pops the re-auth window without waiting for a restart.
    ensureSchwabAuthForRefresh();
    // Already running → join that run so this caller also learns the result.
    if (refresh.running && refresh.promise) {
      const r = await refresh.promise;
      res.end(JSON.stringify({ status: r.code === 0 ? "done" : "error", ...r }));
      return;
    }
    // Ran recently → skip (rate-limit friendly; data is already fresh enough).
    if (Date.now() - refresh.lastFinish < REFRESH_THROTTLE_MS) {
      res.end(
        JSON.stringify({ status: "skipped", sinceMs: Date.now() - refresh.lastFinish }),
      );
      return;
    }
    refresh.running = true;
    refresh.promise = runAggregator();
    const r = await refresh.promise;
    refresh.running = false;
    refresh.lastFinish = Date.now();
    refresh.promise = null;
    res.end(JSON.stringify({ status: r.code === 0 ? "done" : "error", ...r }));
    return;
  }

  // ── Recompute the YTD real return (on-demand button; heavy, throttled) ──
  if (req.url === "/api/returns") {
    res.writeHead(200, { "Content-Type": "application/json" });
    if (returnsRun.running && returnsRun.promise) {
      const r = await returnsRun.promise;
      res.end(JSON.stringify({ status: r.code === 0 ? "done" : "error", ...r }));
      return;
    }
    if (Date.now() - returnsRun.lastFinish < RETURNS_THROTTLE_MS) {
      res.end(JSON.stringify({ status: "skipped", sinceMs: Date.now() - returnsRun.lastFinish }));
      return;
    }
    returnsRun.running = true;
    returnsRun.promise = runReturns();
    const r = await returnsRun.promise;
    returnsRun.running = false;
    returnsRun.lastFinish = Date.now();
    returnsRun.promise = null;
    res.end(JSON.stringify({ status: r.code === 0 ? "done" : "error", ...r }));
    return;
  }

  // ── Live holdings: build `var PORTFOLIO` from the aggregator's feed ──────
  // Reads public/data/portfolio.json (positions pulled from broker APIs by the
  // stock-portfolio aggregator) and merges public/data/metadata.json (the
  // hand-maintained Core/Satellite + group classification). Emitted as a JS
  // file so index.html can load it with a plain <script> tag, exactly like the
  // old hand-written portfolio.js — the frontend reads `PORTFOLIO` unchanged.
  //
  // On any failure this emits NO assignment (just a comment), so the fallback
  // PORTFOLIO still hardcoded in portfolio.js stays in effect and the dashboard
  // never breaks just because the feed is missing/stale.
  if (req.url === "/portfolio.holdings.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    try {
      const dataDir = path.join(__dirname, "public", "data");
      const feed = JSON.parse(
        fs.readFileSync(path.join(dataDir, "portfolio.json"), "utf8"),
      );
      const meta = JSON.parse(
        fs.readFileSync(path.join(dataDir, "metadata.json"), "utf8"),
      );
      res.end(buildHoldingsJS(feed, meta));
    } catch (e) {
      console.warn("portfolio.holdings.js: feed unavailable, using fallback —", e.message);
      res.end(
        "/* live holdings feed unavailable (" +
          String(e.message).replace(/\*\//g, "") +
          "); using hardcoded PORTFOLIO fallback from portfolio.js */\n" +
          "FEED_ALERTS = [{ broker: \"全部券商\", status: \"missing\", lastOk: null, error: " +
          JSON.stringify(String(e.message)) + " }];\n",
      );
    }
    return;
  }

  // Serve static files from public/
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".jsx": "text/javascript",
    ".json": "application/json",
    ".css": "text/css",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
  };
  // 首頁：私人模組在才載入 public/src/private/*.jsx，並告訴前端交易功能開著 (window.FEATURES)
  const pathname = req.url.split("?")[0];
  if (pathname === "/" || pathname === "/index.html") {
    let html = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
    const privDir = path.join(__dirname, "public", "src", "private");
    const files = PRIV && fs.existsSync(privDir) ? fs.readdirSync(privDir).filter((f) => f.endsWith(".jsx")).sort() : [];
    const tags = [`<script>window.FEATURES = ${JSON.stringify({ trading: !!PRIV })};</script>`,
      ...files.map((f) => `<script type="text/babel" src="src/private/${f}"></script>`)].join("\n    ");
    html = html.replace("<!-- PRIVATE_SCRIPTS -->", tags);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(html);
  }
  // 開源模擬 (PUBLIC_ONLY=1)：私人前端檔也當作不存在
  if (!PRIV && pathname.startsWith("/src/private/")) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("Not found");
  }
  // strip any query string (e.g. cache-buster ?_=123) before resolving the file
  const filePath = httpGuard.resolveStatic(path.join(__dirname, "public"), pathname);
  if (!filePath) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end("forbidden path");
  }
  const ext = path.extname(filePath);
  // 不指定編碼 = Buffer：圖片等二進位檔用文字讀會壞掉
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found: " + req.url);
    }
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(content);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n  Home dashboard running at:\n`);
  console.log(`     http://localhost:${PORT}\n`);
  checkSchwabAuthOnStartup();
  // 自動待辦每 30 分鐘同步一次 (面板 / 機器人讀 /api/todos 時也會順便同步)
  const runSync = () => syncTodos({ force: true }).catch((e) => console.error("[todos] 自動待辦同步失敗：", e.message));
  setTimeout(runSync, 60 * 1000);
  setInterval(runSync, 30 * 60 * 1000);
  // 行程背景先抓好，面板打開就有
  const warmCal = () => CALENDARS.forEach((c) => refreshIcs(c.secret).catch((e) => console.error(`[calendar] ${c.name} 更新失敗：`, e.message)));
  setTimeout(warmCal, 5 * 1000);
  setInterval(warmCal, ICS_TTL);
  console.log(`  Press Ctrl+C to stop.\n`);
});
