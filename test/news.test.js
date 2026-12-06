/*
  lib/news.js — 每日新聞摘要的純函式 (RSS 解析、去重、近 24h 過濾、Telegram 排版)
*/
const test = require("node:test");
const assert = require("node:assert");
const N = require("../lib/news");

const RSS = `<?xml version="1.0"?><rss><channel><title>Feed</title>
<item><title><![CDATA[Nvidia jumps 31% as Huang returns]]></title><link>https://x.com/a</link>
<pubDate>Tue, 24 Nov 2026 03:00:00 GMT</pubDate><description><![CDATA[<p>Shares <b>soared</b> &amp; more.</p>]]></description></item>
<item><title>Fed &amp; rates: what&#39;s next</title><link>https://x.com/b</link><pubDate>Mon, 23 Nov 2026 01:00:00 GMT</pubDate></item>
</channel></rss>`;

const ATOM = `<feed><entry><title type="html">Apple ships M6</title><link rel="alternate" href="https://v.com/m6"/>
<updated>2026-11-24T02:00:00Z</updated><summary>New chip.</summary></entry></feed>`;

test("parseFeed：RSS item — CDATA、HTML entity、去掉摘要裡的 tag、時間轉 ms", () => {
  const items = N.parseFeed(RSS, "CNBC");
  assert.strictEqual(items.length, 2);
  assert.deepStrictEqual(items[0], {
    source: "CNBC",
    title: "Nvidia jumps 31% as Huang returns",
    link: "https://x.com/a",
    summary: "Shares soared & more.",
    ts: Date.parse("2026-11-24T03:00:00Z"),
  });
  assert.strictEqual(items[1].title, "Fed & rates: what's next");
  assert.strictEqual(items[1].summary, "");
});

test("parseFeed：Atom entry — link 在 href 屬性、時間用 updated", () => {
  const [e] = N.parseFeed(ATOM, "Verge");
  assert.strictEqual(e.title, "Apple ships M6");
  assert.strictEqual(e.link, "https://v.com/m6");
  assert.strictEqual(e.ts, Date.parse("2026-11-24T02:00:00Z"));
});

test("parseCnyes：鉅亨網 JSON — publishAt 是秒，連結由 newsId 組出", () => {
  const json = { items: { data: [{ newsId: 6670408, title: "黃仁勳復職", summary: "輝達&#10;大漲", publishAt: 1795494616 }] } };
  assert.deepStrictEqual(N.parseCnyes(json), [
    { source: "鉅亨網", title: "黃仁勳復職", link: "https://news.cnyes.com/news/id/6670408", summary: "輝達 大漲", ts: 1795494616000 },
  ]);
});

test("selectRecent：只留 since 之後、無時間的丟掉、相同標題 (忽略大小寫標點) 只留一則、新的在前", () => {
  const since = Date.parse("2026-11-23T08:00:00Z");
  const items = [
    { title: "Old news", ts: since - 1 },
    { title: "No time", ts: null },
    { title: "Nvidia jumps 31%!", ts: since + 10, source: "A" },
    { title: "nvidia jumps 31%", ts: since + 20, source: "B" },
    { title: "Fed holds", ts: since + 5 },
  ];
  const out = N.selectRecent(items, since);
  assert.deepStrictEqual(out.map((i) => i.title), ["nvidia jumps 31%", "Fed holds"]);
});

test("selectRecent：每個來源最多 perSource 則，避免單一大量來源洗版", () => {
  const since = 0;
  const items = Array.from({ length: 5 }, (_, i) => ({ title: `t${i}`, ts: i + 1, source: "Big" })).concat([{ title: "x", ts: 1, source: "Small" }]);
  const out = N.selectRecent(items, since, { perSource: 2 });
  assert.deepStrictEqual(out.map((i) => i.title), ["t4", "t3", "x"]);
});

test("formatDigest：分區排版、HTML escape、標出相關持股、連結用索引對回原始新聞", () => {
  const items = [{ link: "https://x.com/a?x=1&y=2" }, { link: "https://x.com/b" }];
  const digest = {
    overview: ["AI 股 <大漲>", "升息仍是風險"],
    sections: [
      { name: "市場", stories: [{ headline: "輝達 +31%", why: "黃仁勳回任", tickers: ["NVDA"], refs: [0] }] },
      { name: "科技", stories: [] },
      { name: "台股", stories: [{ headline: "台積電", why: "", tickers: [], refs: [1, 9] }] },
    ],
  };
  const text = N.formatDigest(digest, items, "11/24 (二)");
  assert.match(text, /^<b>📰 11\/24 \(二\) 早報<\/b>/);
  assert.match(text, /▸ AI 股 &lt;大漲&gt;\n▸ 升息仍是風險/); // 重點一行一點
  assert.match(text, /<b>市場<\/b>/);
  assert.doesNotMatch(text, /<b>科技<\/b>/); // 空區塊不印
  assert.match(text, /<b>1\. 輝達 \+31%<\/b>  <code>NVDA<\/code>/);
  assert.match(text, /<a href="https:\/\/x.com\/a\?x=1&amp;y=2">/);
  assert.doesNotMatch(text, /undefined/); // 超出範圍的 ref 9 直接忽略
  assert.doesNotMatch(text, /\n{3,}/); // 留白最多一行空行
});

test("formatDigest：版面留白 — 標題、說明、連結各自一行，則與則之間、區塊之前都空一行", () => {
  const items = [{ link: "https://a" }, { link: "https://b" }];
  const digest = {
    overview: "單句總結也接受",
    sections: [{ name: "市場", stories: [
      { headline: "A", why: "a 的說明", tickers: [], refs: [0] },
      { headline: "B", why: "b 的說明", tickers: [], refs: [1] },
    ] }],
  };
  const text = N.formatDigest(digest, items, "d");
  assert.match(text, /▸ 單句總結也接受/);
  assert.match(text, /\n\n━+\n<b>市場<\/b>\n\n<b>1\. A<\/b>\na 的說明\n🔗 <a href="https:\/\/a">原文<\/a>\n\n<b>2\. B<\/b>/);
});

test("splitMessage：優先在空行 (段落之間) 切開，不把同一則新聞切成兩半", () => {
  const story = (i) => `<b>${i}. 標題</b>\n${"說明".repeat(30)}\n🔗 連結`;
  const text = Array.from({ length: 20 }, (_, i) => story(i + 1)).join("\n\n");
  const parts = N.splitMessage(text, 500);
  assert.ok(parts.length > 1);
  for (const p of parts) {
    assert.ok(p.length <= 500);
    assert.match(p, /^<b>\d+\. 標題<\/b>/); // 每段都從一則新聞的開頭起
    assert.match(p, /🔗 連結$/);
  }
});

test("splitMessage：超過上限時在行尾切開，每段都不超過上限", () => {
  const text = Array.from({ length: 50 }, (_, i) => `line ${i} ${"x".repeat(80)}`).join("\n");
  const parts = N.splitMessage(text, 1000);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 1000);
  assert.strictEqual(parts.join("\n"), text);
});

test("filterTickers：只留真的在持股/觀察名單裡的代號，忽略 .TW/.TWO 後綴與大小寫，回傳清單裡的寫法", () => {
  const digest = { sections: [{ name: "x", stories: [{ tickers: ["NVDA", "SPY", "2330.TW", "crwd", "6488"] }] }] };
  const out = N.filterTickers(digest, ["NVDA", "2330", "6488.TWO"]);
  assert.deepStrictEqual(out.sections[0].stories[0].tickers, ["NVDA", "2330", "6488.TWO"]);
});

// ── 面板用：摘要 → 一天的頁面資料、保留最近幾天 ─────────────────────────────
test("toPageDay：refs 換成原文連結 (最多 3 個、跳過不存在的編號)，保留標題 / 說明 / 代號", () => {
  const items = [
    { source: "CNBC", title: "A", link: "https://a", ts: 1 },
    { source: "鉅亨網", title: "B", link: "https://b", ts: 2 },
    { source: "TechCrunch", title: "C", link: "https://c", ts: 3 },
    { source: "Verge", title: "D", link: "https://d", ts: 4 },
  ];
  const digest = {
    overview: ["一", "二"],
    sections: [
      { name: "🌎 市場與總經", stories: [{ headline: "H", why: "W", tickers: ["NVDA"], refs: [1, 99, 0, 2, 3] }] },
      { name: "💻 科技與 AI", stories: [] },
    ],
  };
  const day = N.toPageDay(digest, items, { date: "2026-11-25", generatedAt: "2026-11-25T08:00:00Z" });
  assert.deepStrictEqual(day, {
    date: "2026-11-25",
    generatedAt: "2026-11-25T08:00:00Z",
    overview: ["一", "二"],
    sections: [
      {
        name: "🌎 市場與總經",
        stories: [{
          headline: "H", why: "W", tickers: ["NVDA"],
          links: [
            { source: "鉅亨網", title: "B", url: "https://b" },
            { source: "CNBC", title: "A", url: "https://a" },
            { source: "TechCrunch", title: "C", url: "https://c" },
          ],
        }],
      },
    ],
  });
});

test("mergeArchive：同一天覆蓋、新的在前、只留 keep 天、舊檔壞掉當空的", () => {
  const d = (date, tag) => ({ date, tag });
  const prev = { days: [d("2026-11-24", "old"), d("2026-11-23", "x"), d("2026-11-22", "y")] };
  const out = N.mergeArchive(prev, d("2026-11-24", "new"), 2);
  assert.deepStrictEqual(out.days, [d("2026-11-24", "new"), d("2026-11-23", "x")]);
  assert.deepStrictEqual(N.mergeArchive(null, d("2026-11-25", "a")).days, [d("2026-11-25", "a")]);
  assert.deepStrictEqual(N.mergeArchive({ days: "bad" }, d("2026-11-25", "a")).days, [d("2026-11-25", "a")]);
  assert.deepStrictEqual(N.mergeArchive(prev, d("2026-11-25", "z")).days.map((x) => x.date), ["2026-11-25", "2026-11-24", "2026-11-23", "2026-11-22"]);
});

test("needsRun：08:00 以後、今天還沒有摘要才跑 (補跑錯過的早報)", () => {
  const days = [{ date: "2026-12-05" }];
  assert.strictEqual(N.needsRun(days, "2026-12-06", 9), true);
  assert.strictEqual(N.needsRun(days, "2026-12-06", 7), false); // 還沒 08:00
  assert.strictEqual(N.needsRun([{ date: "2026-12-06" }, ...days], "2026-12-06", 15), false); // 今天做過了
  assert.strictEqual(N.needsRun([], "2026-12-06", 8), true);
  assert.strictEqual(N.needsRun(null, "2026-12-06", 8), true);
});
