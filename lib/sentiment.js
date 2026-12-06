/*
  散戶情緒 — 純函式 (不碰網路 / 檔案)
  ==================================
  每個市場兩個分數，都是 0 (極度恐慌) – 100 (極度貪婪)：
    • retail：散戶「怎麼說」— PTT 文章丟給 LLM 打分 (scripts/sentiment.js；美股無此項)
    • market：市場「怎麼做」— 純數據，這個檔案算
        美股 = 自算的恐懼貪婪 (CNN 七項裡能用免費資料重現的四項 + VIX 絕對值)
        台股 = 融資餘額 20 日變化 + 加權指數對半年線的位置
  兩者平均成最終分數；差 30 分以上標記「背離」(嘴上喊多、手上在跑，或相反)。

  散戶情緒是反指標：極度貪婪偏向減碼/收緊停損，極度恐慌偏向分批承接。
  只在進入極端區時推播 (alertDecision)，並用遲滯避免在門檻附近天天推。
*/

// ── 線性映射：x 在 fear 端 → 0，在 greed 端 → 100，超出就夾住 ────────────────
function lin(x, fear, greed) {
  const t = (x - fear) / (greed - fear);
  return Math.max(0, Math.min(100, t * 100));
}

// 分區照 CNN Fear & Greed：0–25 / 25–45 / 45–55 / 55–75 / 75–100
const ZONES = [
  { key: "extreme_fear",  max: 25,  label: "極度恐慌", icon: "😱" },
  { key: "fear",          max: 45,  label: "恐慌",     icon: "😟" },
  { key: "neutral",       max: 55,  label: "中性",     icon: "😐" },
  { key: "greed",         max: 75,  label: "貪婪",     icon: "😏" },
  { key: "extreme_greed", max: 101, label: "極度貪婪", icon: "🤑" },
];
function zoneOf(score) {
  if (score == null) return null;
  return ZONES.find((z) => (z.key === "extreme_fear" ? score <= z.max : score < z.max));
}

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const has = (...xs) => xs.every((x) => x != null && Number.isFinite(x));

function gauge(parts) {
  const ok = parts.filter(Boolean);
  if (!ok.length) return null;
  return { score: avg(ok.map((p) => p.score)), parts: ok };
}

// ── 美股：自算恐懼貪婪 ──────────────────────────────────────────────────────
// 門檻取「一般行情的大波動」：S&P 離 125 日線 ±10%、VIX 離 50 日均 ±40%、
// VIX 絕對值 30 / 18 / 12、股債 20 日報酬差 ±10%、垃圾債 vs 公債 ±3% — 打到邊界就是 0 / 100。
function usGauge(d) {
  return gauge([
    has(d.spx, d.spxMa125) && {
      key: "momentum", label: "S&P 500 vs 125 日線",
      value: d.spx / d.spxMa125 - 1, score: lin(d.spx / d.spxMa125 - 1, -0.10, 0.10),
    },
    has(d.vix, d.vixMa50) && {
      key: "volatility", label: "VIX vs 50 日均",
      value: d.vix / d.vixMa50 - 1, score: lin(d.vix / d.vixMa50 - 1, 0.40, -0.40),
    },
    // VIX 絕對值 (1990 起)：≥30 歷史上多半是好買點 → 0；中位數約 18 → 50；
    // ≤12 已是平靜盤的底部 (低於 10 極少見) → 100。中位數兩側斜率不同，分兩段線性
    has(d.vix) && {
      key: "vixLevel", label: "VIX", unit: "level",
      value: d.vix, score: d.vix >= 18 ? lin(d.vix, 30, 18) / 2 : 50 + lin(d.vix, 18, 12) / 2,
    },
    has(d.spyRet20, d.tltRet20) && {
      key: "safeHaven", label: "股票 − 公債 (20 日)",
      value: d.spyRet20 - d.tltRet20, score: lin(d.spyRet20 - d.tltRet20, -0.10, 0.10),
    },
    has(d.hygRet20, d.iefRet20) && {
      key: "junkBond", label: "垃圾債 − 公債 (20 日)",
      value: d.hygRet20 - d.iefRet20, score: lin(d.hygRet20 - d.iefRet20, -0.03, 0.03),
    },
  ]);
}

// ── 台股：融資餘額 + 指數動能 ────────────────────────────────────────────────
// 融資 = 散戶借錢買股，20 日增減 ±10% 是很大的槓桿變化 (斷頭潮 / 追價潮)。
function twGauge(d) {
  return gauge([
    has(d.twii, d.twiiMa125) && {
      key: "momentum", label: "加權指數 vs 125 日線",
      value: d.twii / d.twiiMa125 - 1, score: lin(d.twii / d.twiiMa125 - 1, -0.10, 0.10),
    },
    has(d.marginNow, d.marginPrev) && {
      key: "margin", label: "融資餘額 20 日變化",
      value: d.marginNow / d.marginPrev - 1, score: lin(d.marginNow / d.marginPrev - 1, -0.10, 0.10),
    },
  ]);
}

// ── PTT 解析 ────────────────────────────────────────────────────────────────
const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));

// 推文數欄位：爆 = 100+、X1..X9 = 噓多 (−10..−90)、XX = −100、空白 = 0
function nrecValue(t) {
  t = (t || "").trim();
  if (!t) return 0;
  if (t === "爆") return 100;
  if (t === "XX") return -100;
  const x = /^X(\d)$/.exec(t);
  if (x) return -10 * Number(x[1]);
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

function parsePttIndex(html) {
  const prev = /<a class="btn wide" href="([^"]+)">&lsaquo; 上頁<\/a>/.exec(html);
  const posts = [];
  // 首頁最下面的置底文 (板規、公告) 在分隔線之後，發文時間很舊 — 不算
  const body = html.split('<div class="r-list-sep"></div>')[0];
  for (const block of body.split('<div class="r-ent">').slice(1)) {
    const a = /<div class="title">\s*<a href="(\/bbs\/[^"]+\/M\.(\d+)\.[^"]+)">([^<]*)<\/a>/.exec(block);
    if (!a) continue; // 已刪除的文章沒有連結
    const nrec = /<div class="nrec">(?:<span[^>]*>([^<]*)<\/span>)?<\/div>/.exec(block);
    posts.push({
      title: decode(a[3].trim()),
      url: "https://www.ptt.cc" + a[1],
      push: nrecValue(nrec ? nrec[1] : ""),
      ts: Number(a[2]),
    });
  }
  return { posts, prevPage: prev ? prev[1] : null };
}

function parsePttPushes(html) {
  const counts = { up: 0, down: 0, neutral: 0 };
  const lines = [];
  const re = /<div class="push">\s*<span[^>]*push-tag[^>]*>([^<]*)<\/span>\s*<span[^>]*push-userid[^>]*>[^<]*<\/span>\s*<span[^>]*push-content[^>]*>([^<]*)<\/span>/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1].trim();
    const text = decode(m[2]).replace(/^:\s*/, "").trim();
    if (tag === "推") counts.up++;
    else if (tag === "噓") counts.down++;
    else counts.neutral++;
    lines.push(`${tag} ${text}`);
  }
  return { counts, lines };
}

// ── 合成 ────────────────────────────────────────────────────────────────────
const DIVERGENCE = 30;
function combine({ retail, market }) {
  const xs = [retail, market].filter((x) => x != null);
  if (!xs.length) return null;
  let divergence = null;
  if (retail != null && market != null) {
    if (retail - market >= DIVERGENCE) divergence = "retail_hotter";
    else if (market - retail >= DIVERGENCE) divergence = "retail_colder";
  }
  return { score: avg(xs), divergence };
}

// ── 極端推播判斷 ────────────────────────────────────────────────────────────
// 進入極端區 (≤25 / ≥75，同 CNN) 推一次；回到 35–65 才解除。25–35、65–75 是遲滯帶：
// 維持原狀態，避免分數在 25 上下抖動時天天推。
const EXTREME_FEAR = 25, EXTREME_GREED = 75, REARM_LO = 35, REARM_HI = 65;
function alertDecision(score, prevState) {
  if (score == null) return { alert: null, state: prevState };
  const z = score <= EXTREME_FEAR ? "extreme_fear" : score >= EXTREME_GREED ? "extreme_greed" : null;
  if (z) return { alert: z !== prevState ? z : null, state: z };
  if (score >= REARM_LO && score <= REARM_HI) return { alert: null, state: null };
  return { alert: null, state: prevState };
}

// VIX 收盤突破 30 (歷史上多半是好買點) 推一次；回到 25 以下才重新武裝，避免在 30 附近天天推。
const VIX_ALERT = 30, VIX_REARM = 25;
function vixAlertDecision(vix, prevState) {
  if (vix == null || !Number.isFinite(vix)) return { alert: false, state: prevState };
  if (vix >= VIX_ALERT) return { alert: prevState !== "above", state: "above" };
  if (vix < VIX_REARM) return { alert: false, state: null };
  return { alert: false, state: prevState };
}

module.exports = {
  vixAlertDecision,
  lin, zoneOf, ZONES, usGauge, twGauge,
  nrecValue, parsePttIndex, parsePttPushes,
  combine, alertDecision,
};
