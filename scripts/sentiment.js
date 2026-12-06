#!/usr/bin/env node
/*
  每日散戶情緒 — 台股 / 美股，各給 0 (極度恐慌) – 100 (極度貪婪)
  ==========================================================================

  每個市場兩個分數 (邏輯在 lib/sentiment.js)：
    • retail 散戶怎麼說 (僅台股)：PTT Stock 版過去 24 小時的文章標題 + 熱門文留言 → Claude 打分
        美股沒有散戶發言來源 — Reddit 新申請 API 需送審、未登入一律 403，Stocktwits / AAII
        也擋程式抓取，所以美股只看下面的數據指標。
    • market 市場怎麼做：純數據
        台股 = 證交所融資餘額 20 日變化 + 加權指數 vs 125 日線
        美股 = 自算恐懼貪婪 (S&P vs 125 日線、VIX vs 50 日均、VIX 絕對值、股債強弱、垃圾債強弱)
  兩者平均 = 最終分數。結果追加到 public/data/sentiment.json (儀表板讀它)。

  VIX 收盤 ≥30 另外推一次 (回到 25 以下才重新武裝，lib/sentiment.js vixAlertDecision)。
  只在情緒「進入」極端區 (≤25 / ≥75，同 CNN 分區) 時推 Telegram，同一次極端只推一次；
  回到 35–65 才重新武裝 (lib/sentiment.js alertDecision)。

  缺什麼就跳過什麼，不讓整支失敗：
    • 沒有 Anthropic 憑證 (ANTHROPIC_API_KEY 或 `ant auth login`) → 只算數據那半邊

  執行：
    node scripts/sentiment.js             # 正常跑
    node scripts/sentiment.js --dry-run   # 印結果，不寫檔、不推播
    node scripts/sentiment.js --no-llm    # 不呼叫 Claude (省錢測試用)

  設定 (.env)：
    ANTHROPIC_API_KEY=sk-ant-...           # 或改用 `ant auth login`
    SENTIMENT_MODEL=claude-haiku-5-5       # 選填，預設 Haiku 5.5；要更細的判讀可設 claude-opus-5-5
*/

const fs = require("fs");
const path = require("path");
const S = require("../lib/sentiment");

const ROOT = path.join(__dirname, "..");
const OUT_FILE = path.join(ROOT, "public", "data", "sentiment.json");
const STATE_FILE = path.join(ROOT, "data", "sentiment-state.json");
const KEEP_DAYS = 400;

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const NO_LLM = args.includes("--no-llm");

const UA = "Mozilla/5.0 (stock-dashboard personal sentiment script)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

function loadEnv() {
  const f = path.join(ROOT, ".env");
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v && !(k in process.env)) process.env[k] = v;
  }
}

async function getText(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { "User-Agent": UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.text();
}
const getJson = async (url, opts) => JSON.parse(await getText(url, opts));

// ── 市場數據 ────────────────────────────────────────────────────────────────
async function yahooCloses(symbol, range) {
  const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`);
  return (j?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((x) => x != null);
}
const last = (xs) => xs[xs.length - 1];
const maOf = (xs, n) => (xs.length >= n ? xs.slice(-n).reduce((a, b) => a + b, 0) / n : null);
const retOf = (xs, n) => (xs.length > n ? last(xs) / xs[xs.length - 1 - n] - 1 : null);

async function safe(label, fn) {
  try {
    return await fn();
  } catch (e) {
    log(`⚠️ ${label}: ${e.message}`);
    return null;
  }
}

async function usMarket() {
  const [spx, vix, spy, tlt, hyg, ief] = await Promise.all(
    [["^GSPC", "1y"], ["^VIX", "6mo"], ["SPY", "3mo"], ["TLT", "3mo"], ["HYG", "3mo"], ["IEF", "3mo"]]
      .map(([s, r]) => safe(`Yahoo ${s}`, () => yahooCloses(s, r)).then((x) => x || [])),
  );
  return S.usGauge({
    spx: last(spx), spxMa125: maOf(spx, 125),
    vix: last(vix), vixMa50: maOf(vix, 50),
    spyRet20: retOf(spy, 20), tltRet20: retOf(tlt, 20),
    hygRet20: retOf(hyg, 20), iefRet20: retOf(ief, 20),
  });
}

// 證交所信用交易統計：「融資金額(仟元)」的今日餘額。非交易日沒資料，往前找。
async function twseMarginOn(date) {
  for (let i = 0; i < 8; i++) {
    const d = new Date(date.getTime() - i * 86400000);
    const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
    const j = await getJson(`https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${ymd}&selectType=MS&response=json`);
    const row = j?.tables?.[0]?.data?.find((r) => String(r[0]).startsWith("融資金額"));
    if (j?.stat === "OK" && row) return { date: ymd, value: Number(String(row[5]).replace(/,/g, "")) };
    await sleep(400); // 證交所有頻率限制
  }
  return null;
}

async function twMarket(marginSeries) {
  const twii = (await safe("Yahoo ^TWII", () => yahooCloses("^TWII", "1y"))) || [];
  let now, prev;
  if (marginSeries && marginSeries.length > 20) {
    // 有每日序列 (scripts/margin.js) 就精確取 20 個交易日前，和 dashboard 融資卡一致
    now = marginSeries[marginSeries.length - 1];
    prev = marginSeries[marginSeries.length - 21];
  } else {
    now = await safe("TWSE 融資 (今)", () => twseMarginOn(new Date()));
    // 20 個交易日 ≈ 28 個日曆天
    prev = now ? await safe("TWSE 融資 (20 日前)", () => twseMarginOn(new Date(Date.now() - 28 * 86400000))) : null;
  }
  const g = S.twGauge({ twii: last(twii), twiiMa125: maOf(twii, 125), marginNow: now?.value, marginPrev: prev?.value });
  if (g && now) g.marginNow = now;
  return g;
}

// ── PTT ─────────────────────────────────────────────────────────────────────
async function pttPosts() {
  const since = Date.now() / 1000 - 86400;
  let url = "https://www.ptt.cc/bbs/Stock/index.html";
  const posts = [];
  for (let page = 0; page < 20 && url; page++) {
    const { posts: ps, prevPage } = S.parsePttIndex(await getText(url));
    posts.push(...ps);
    if (ps.length && Math.min(...ps.map((p) => p.ts)) < since) break;
    url = prevPage ? "https://www.ptt.cc" + prevPage : null;
    await sleep(300);
  }
  const recent = posts.filter((p) => p.ts >= since && !/^\[公告\]/.test(p.title));
  // 推文數最高的 10 篇，抓留言 (留言最能反映即時情緒)
  const hot = [...recent].sort((a, b) => b.push - a.push).slice(0, 10);
  const counts = { up: 0, down: 0, neutral: 0 };
  for (const p of hot) {
    const r = await safe(`PTT ${p.url}`, async () => S.parsePttPushes(await getText(p.url)));
    if (r) {
      p.comments = r.lines.slice(-40); // 最新的 40 則 — 閒聊串動輒上千則，越新越反映當下
      for (const k of Object.keys(counts)) counts[k] += r.counts[k];
    }
    await sleep(300);
  }
  return { posts: recent, hot, counts };
}

// ── Claude 打分 ─────────────────────────────────────────────────────────────
const MODEL = process.env.SENTIMENT_MODEL || "claude-haiku-5-5";
// 伺服器端拒答備援 (refusal → 自動改由合適的模型重跑)；Haiku 不支援，只在其他模型上開
const USE_FALLBACKS = !/haiku/.test(MODEL);

const SCHEMA = {
  type: "object",
  properties: {
    score: { type: "integer", description: "0 = 極度恐慌, 50 = 中性, 100 = 極度貪婪" },
    summary: { type: "string", description: "繁體中文，120 字內，今天散戶在想什麼" },
    bullish: { type: "array", items: { type: "string" }, description: "看多的主要論點/題材，最多 4 個，繁中短句" },
    bearish: { type: "array", items: { type: "string" }, description: "看空/擔憂的主要論點，最多 4 個，繁中短句" },
    examples: { type: "array", items: { type: "string" }, description: "最能代表今天情緒的 3 個原文標題或留言 (原文照抄)" },
  },
  required: ["score", "summary", "bullish", "bearish", "examples"],
  additionalProperties: false,
};

const SYSTEM = `你是市場情緒分析師。使用者會給你某個股票論壇過去 24 小時的文章與留言，請判斷「散戶」整體情緒，打 0–100 分：
0–25 極度恐慌 (停損、斷頭、崩盤、不敢買)；25–45 恐慌；45–55 中性；55–75 貪婪；75–100 極度貪婪 (all in、借錢、梭哈、只漲不跌、FOMO)。
判斷時：
- 看情緒強度與一致性，而不是單一利多利空新聞本身。新聞標題只是背景，留言與心得文才是散戶真實情緒。
- 反諷、迷因、自嘲很常見 (例如「畢業」「住套房」「歐印」「to the moon」「bag holder」)，請照實際語意理解。
- 推/噓數與 upvote 代表認同度，熱門內容權重較高。
- 不要給投資建議，只描述情緒。`;

async function scoreRetail(client, market, payload) {
  const req = {
    model: MODEL,
    max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: `市場：${market}\n\n${payload}` }],
  };
  const res = USE_FALLBACKS
    ? await client.beta.messages.create({ ...req, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
    : await client.messages.create(req);
  if (res.stop_reason === "refusal") throw new Error(`Claude 拒答 (${res.stop_details?.category ?? "unknown"})`);
  if (res.stop_reason === "max_tokens") throw new Error("輸出被 max_tokens 截斷");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const out = JSON.parse(text);
  out.score = Math.max(0, Math.min(100, Math.round(out.score)));
  out.model = res.model;
  out.usage = { input: res.usage.input_tokens, output: res.usage.output_tokens };
  return out;
}

function pttPayload({ posts, hot, counts }) {
  const lines = [`PTT Stock 版，過去 24 小時共 ${posts.length} 篇。熱門 10 篇留言合計 推 ${counts.up} / 噓 ${counts.down} / → ${counts.neutral}。`, "", "## 所有文章標題 (推文數)"];
  for (const p of posts) lines.push(`(${p.push}) ${p.title}`);
  lines.push("", "## 熱門文章留言");
  for (const p of hot) {
    lines.push(`### ${p.title} (${p.push})`);
    for (const c of p.comments || []) lines.push(c);
  }
  return lines.join("\n");
}

async function makeClient() {
  if (NO_LLM) return null;
  const Anthropic = require("@anthropic-ai/sdk").default;
  // SDK 預設 10 分鐘逾時 × 重試：11/25 早上一次請求卡住拖了 18 分鐘還是失敗 (同時段早報也一樣)。
  // 評分正常 10–20 秒就回來，所以 2 分鐘逾時、多重試幾次
  return new Anthropic({ timeout: 120_000, maxRetries: 4 });
}

// ── 推播 ────────────────────────────────────────────────────────────────────
const MARKET_NAME = { TW: "🇹🇼 台股", US: "🇺🇸 美股" };
const ACTION = {
  extreme_greed: "散戶極度貪婪 → 反指標偏空：短線收緊停損、別追高；長線暫停加碼。",
  extreme_fear: "散戶極度恐慌 → 反指標偏多：長線可對觀察名單的 🧺 分批承接；短線仍等右側訊號再進。",
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function alertText(mkt, m, zoneKey) {
  const z = S.zoneOf(m.final.score);
  const lines = [`<b>${z.icon} ${MARKET_NAME[mkt]}散戶情緒：${z.label} ${Math.round(m.final.score)}</b>`];
  if (m.retail) lines.push(`散戶怎麼說 (${m.retail.source})：${m.retail.score}`);
  if (m.market) lines.push(`市場怎麼做 (數據)：${Math.round(m.market.score)}`);
  if (m.final.divergence) lines.push(m.final.divergence === "retail_hotter" ? "⚠️ 背離：嘴上比數據樂觀 — 散戶喊多、資金在撤" : "⚠️ 背離：嘴上比數據悲觀 — 散戶喊空、資金沒跑");
  if (m.retail?.summary) lines.push("", esc(m.retail.summary));
  lines.push("", ACTION[zoneKey]);
  return lines.join("\n");
}

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("沒有 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID");
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram: ${j.description}`);
}

// ── main ────────────────────────────────────────────────────────────────────
function vixAlertText(vix, us) {
  const score = us?.final?.score;
  return [
    `😱 <b>VIX 收盤 ${vix.toFixed(1)}，突破 30</b>`,
    "歷史上 VIX 30 以上多半是好買點（恐慌高峰附近）。",
    score != null ? `美股情緒 ${Math.round(score)}（${S.zoneOf(score).label}）` : null,
    "→ 對照美股買回批次的推播再決定；VIX 回到 25 以下後才會再提醒。",
  ].filter(Boolean).join("\n");
}

async function main() {
  loadEnv();
  require("../lib/keychain").fillEnv(["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY"]); // 鑰匙圈優先於 .env
  const client = await makeClient();
  const llm = async (label, market, payload) => {
    if (!client) return null;
    return safe(`Claude ${label}`, () => scoreRetail(client, market, payload));
  };

  // 融資去槓桿序列 (dashboard 卡片) 先更新，台股數據的「融資 20 日變化」直接用它；--dry-run 不寫檔
  const marginFile = DRY_RUN ? null : await safe("融資序列", () => require("./margin").updateMargin({ log }));
  // 半導體抄底卡片 (SOXX)，跟情緒分數互不依賴
  if (!DRY_RUN) await safe("SOXX 抄底", () => require("./semis").updateSemis({ log }));
  // 美股融資 (FINRA 月資料，約晚 3–4 週)
  if (!DRY_RUN) await safe("FINRA 融資", () => require("./finra").updateFinra({ log }));
  // 美國信用壓力 (FRED 利差 / 金融壓力指數 + Yahoo MOVE、BIZD、KRE)
  if (!DRY_RUN) await safe("信用壓力", () => require("./credit").updateCredit({ log }));
  // 國發會景氣燈號 + 台股過熱 (維持率長期過熱 且 連續紅燈)；要在融資序列之後
  if (!DRY_RUN) await safe("景氣燈號", () => require("./ndc").updateNdc({ log }));
  const [twData, usData, ptt] = await Promise.all([
    safe("台股數據", () => twMarket(marginFile?.series)),
    safe("美股數據", usMarket),
    safe("PTT", pttPosts).then((r) => r || safe("PTT 重試", pttPosts)),
  ]);
  if (ptt) log(`PTT：24 小時內 ${ptt.posts.length} 篇，熱門 ${ptt.hot.length} 篇留言 推 ${ptt.counts.up} / 噓 ${ptt.counts.down} / → ${ptt.counts.neutral}`);

  const twRetail = ptt?.posts?.length
    ? await llm("PTT", "台股 (PTT Stock 版)", pttPayload(ptt)).then((r) => r && { ...r, source: "PTT", posts: ptt.posts.length, pushes: ptt.counts })
    : null;

  const build = (retail, market) => {
    const final = S.combine({ retail: retail?.score ?? null, market: market?.score ?? null });
    return final ? { retail, market, final, zone: S.zoneOf(final.score).key } : null;
  };
  const record = {
    date: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }),
    generatedAt: new Date().toISOString(),
    markets: { TW: build(twRetail, twData), US: build(null, usData) },
  };
  // 散戶分數缺席的原因，讓面板不要一律顯示「需要金鑰」
  if (record.markets.TW && !twRetail) record.markets.TW.retailMissing = !client ? "no-llm" : !ptt ? "ptt" : "llm";

  for (const [k, m] of Object.entries(record.markets)) {
    if (!m) { log(`${k}: 沒有資料`); continue; }
    log(`${k}: 最終 ${m.final.score.toFixed(1)} (${S.zoneOf(m.final.score).label}) · 散戶 ${m.retail?.score ?? "—"} · 數據 ${m.market ? m.market.score.toFixed(1) : "—"}${m.final.divergence ? " · 背離 " + m.final.divergence : ""}`);
  }
  if (DRY_RUN) {
    console.log(JSON.stringify(record, null, 2));
    return;
  }

  // 歷史：同一天重跑就覆蓋
  let hist = [];
  try { hist = JSON.parse(fs.readFileSync(OUT_FILE, "utf8")); } catch {}
  hist = hist.filter((r) => r.date !== record.date).concat(record).slice(-KEEP_DAYS);
  fs.writeFileSync(OUT_FILE + ".tmp", JSON.stringify(hist, null, 2) + "\n");
  fs.renameSync(OUT_FILE + ".tmp", OUT_FILE);

  // 極端推播
  let state = {};
  try { state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch {}
  for (const [k, m] of Object.entries(record.markets)) {
    const d = S.alertDecision(m?.final?.score ?? null, state[k] ?? null);
    state[k] = d.state;
    if (d.alert) {
      try {
        await sendTelegram(alertText(k, m, d.alert));
        log(`📣 ${k} 推播：${d.alert}`);
      } catch (e) {
        log(`⚠️ ${k} 推播失敗：${e.message}`);
        state[k] = null; // 沒推成功就別記成已推，明天再試
      }
    }
  }
  // VIX 收盤突破 30
  const vixNow = record.markets.US?.market?.parts?.find((p) => p.key === "vixLevel")?.value ?? null;
  const vd = S.vixAlertDecision(vixNow, state.vix ?? null);
  state.vix = vd.state;
  if (vd.alert) {
    try {
      await sendTelegram(vixAlertText(vixNow, record.markets.US));
      log(`📣 VIX 推播：${vixNow.toFixed(1)}`);
    } catch (e) {
      log(`⚠️ VIX 推播失敗：${e.message}`);
      state.vix = null;
    }
  }
  // 投降檢查表 (要用剛算好的台股情緒分數)，升級時推播
  const cap = await safe("投降檢查", () => require("./capitulation").updateCapitulation({ log, sentimentScore: record.markets.TW?.final?.score }));
  if (cap) {
    const d = require("../lib/capitulation").alertDecision(cap.verdict, state.capitulation ?? null);
    state.capitulation = d.state;
    if (d.alert) {
      try {
        await sendTelegram(require("./capitulation").alertText(cap));
        log(`📣 投降推播：${d.alert}`);
      } catch (e) {
        log(`⚠️ 投降推播失敗：${e.message}`);
        state.capitulation = null;
      }
    }
  }

  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
