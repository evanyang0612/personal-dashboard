/*
  每日新聞摘要 (scripts/news.js) 的純函式 — 不碰網路、不碰檔案，方便測試。
    parseFeed    RSS 2.0 / Atom → [{ source, title, link, summary, ts }]
    parseCnyes   鉅亨網 newslist JSON → 同上
    selectRecent 近 N 小時、跨來源去重、每來源限量
    formatDigest Claude 回的摘要 → Telegram HTML
    splitMessage Telegram 單則上限 4096 字元，超過就在段落之間切
  刻意不引入 XML 套件：這幾個 feed 結構很單純，regex 足夠，也維持 server/lib 零依賴。
*/

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(s) {
  return String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

// 摘要裡常夾 HTML (CDATA 包住的 <p><img>)：先解 CDATA/entity，再拔 tag，壓空白
const plain = (s) => decode(decode(s)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : null;
}

function toTs(s) {
  if (!s) return null;
  const t = Date.parse(decode(s).trim());
  return Number.isFinite(t) ? t : null;
}

function parseFeed(xml, source) {
  const out = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    let link = tag(b, "link");
    if (!link || !link.trim()) {
      const m = b.match(/<link[^>]*?(?:rel="alternate"[^>]*?)?href="([^"]+)"/i);
      link = m ? m[1] : "";
    }
    out.push({
      source,
      title: plain(tag(b, "title")),
      link: decode(link).trim(),
      summary: plain(tag(b, "description") ?? tag(b, "summary") ?? ""),
      ts: toTs(tag(b, "pubDate") ?? tag(b, "published") ?? tag(b, "updated") ?? tag(b, "dc:date")),
    });
  }
  return out.filter((i) => i.title);
}

function parseCnyes(json) {
  return (json?.items?.data || []).map((x) => ({
    source: "鉅亨網",
    title: plain(x.title),
    link: `https://news.cnyes.com/news/id/${x.newsId}`,
    summary: plain(x.summary),
    ts: Number.isFinite(x.publishAt) ? x.publishAt * 1000 : null,
  }));
}

const titleKey = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function selectRecent(items, since, { perSource = Infinity } = {}) {
  const sorted = items.filter((i) => i.ts != null && i.ts >= since).sort((a, b) => b.ts - a.ts);
  const seen = new Set();
  const count = {};
  const out = [];
  for (const i of sorted) {
    const k = titleKey(i.title);
    if (seen.has(k)) continue;
    seen.add(k);
    const src = i.source ?? "";
    if ((count[src] = (count[src] || 0) + 1) > perSource) continue;
    out.push(i);
  }
  return out;
}

// Claude 偶爾會標清單外的代號 (例如 SPY)：只留真的在持股/觀察名單裡的，並換成清單裡的寫法
const baseSym = (t) => String(t).toUpperCase().replace(/\.(TW|TWO)$/, "");
function filterTickers(digest, known) {
  const map = new Map(known.map((k) => [baseSym(k), k]));
  for (const sec of digest.sections || [])
    for (const s of sec.stories || []) s.tickers = [...new Set((s.tickers || []).map((t) => map.get(baseSym(t))).filter(Boolean))];
  return digest;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 手機上讀：每則「標題 / 說明 / 連結」各占一行，則與則之間空一行，區塊前加分隔線。
// Telegram 會把連續空行壓掉，所以最多只用一行空行。
const RULE = "━━━━━━━━━━━━";

function formatDigest(digest, items, dateLabel) {
  const blocks = [`<b>📰 ${esc(dateLabel)} 早報</b>`];
  const overview = [].concat(digest.overview || []).filter(Boolean);
  if (overview.length) blocks.push(overview.map((o) => `▸ ${esc(o)}`).join("\n"));
  for (const sec of digest.sections || []) {
    if (!sec.stories?.length) continue;
    blocks.push(`${RULE}\n<b>${esc(sec.name)}</b>`);
    sec.stories.forEach((s, i) => {
      const tick = s.tickers?.length ? `  ${s.tickers.map((t) => `<code>${esc(t)}</code>`).join(" ")}` : "";
      const links = (s.refs || [])
        .map((r) => items[r])
        .filter(Boolean)
        .slice(0, 2)
        .map((it, n) => `<a href="${esc(it.link)}">${n === 0 ? "原文" : "另一篇"}</a>`)
        .join(" · ");
      const lines = [`<b>${i + 1}. ${esc(s.headline)}</b>${tick}`];
      if (s.why) lines.push(esc(s.why));
      if (links) lines.push(`🔗 ${links}`);
      blocks.push(lines.join("\n"));
    });
  }
  return blocks.join("\n\n");
}

// 先以段落 (空行) 為單位裝箱，同一則新聞不會被切成兩則訊息；單一段落本身超過上限才退回逐行切
function splitMessage(text, limit = 4000) {
  const pieces = [];
  for (const para of text.split("\n\n")) {
    if (para.length <= limit) { pieces.push(para); continue; }
    let cur = "";
    for (const line of para.split("\n")) {
      if (cur && cur.length + 1 + line.length > limit) { pieces.push(cur); cur = line; }
      else cur = cur ? `${cur}\n${line}` : line;
    }
    if (cur) pieces.push(cur);
  }
  const parts = [];
  let cur = "";
  for (const p of pieces) {
    if (cur && cur.length + 2 + p.length > limit) { parts.push(cur); cur = p; }
    else cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) parts.push(cur);
  return parts;
}


// ── 面板 (public/data/news.json) ────────────────────────────────────────────
// 摘要 → 一天的頁面資料：refs 換成原文連結，空的區塊拿掉
function toPageDay(digest, items, { date, generatedAt }) {
  const sections = (digest.sections || [])
    .filter((sec) => sec.stories?.length)
    .map((sec) => ({
      name: sec.name,
      stories: sec.stories.map((s) => ({
        headline: s.headline,
        why: s.why,
        tickers: s.tickers || [],
        links: (s.refs || []).map((r) => items[r]).filter(Boolean).slice(0, 3)
          .map((it) => ({ source: it.source, title: it.title, url: it.link })),
      })),
    }));
  return { date, generatedAt, overview: [].concat(digest.overview || []).filter(Boolean), sections };
}

// 同一天重跑就覆蓋；新的在前；只留最近 keep 天
function mergeArchive(prev, day, keep = 14) {
  const old = Array.isArray(prev?.days) ? prev.days.filter((d) => d.date !== day.date) : [];
  const days = [day, ...old].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, keep);
  return { days };
}

// 補跑：launchd 每 30 分鐘叫一次，只有「已經過 startHour 點、今天還沒有摘要」才真的跑。
// Mac 闔上蓋子睡著時 08:00 那次常常跑不完 (只醒幾秒又睡)，打開電腦後會自動補上。
function needsRun(days, today, hour, startHour = 8) {
  if (hour < startHour) return false;
  return !(days || []).some((d) => d && d.date === today);
}

module.exports = { needsRun, toPageDay, mergeArchive, filterTickers, parseFeed, parseCnyes, selectRecent, formatDigest, splitMessage, esc };
