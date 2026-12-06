/*
  lib/sentiment.js 的單元測試 — node --test test/*.test.js
  散戶情緒：市場數據指標 (自算恐懼貪婪)、PTT 解析、合成分數、極端推播判斷。
*/

const test = require("node:test");
const assert = require("node:assert");

const S = require("../lib/sentiment");

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// ── 線性映射 ────────────────────────────────────────────────────────────────
test("lin：把 x 從 [fear, greed] 線性映到 0–100，超出範圍夾住；fear>greed 時反向", () => {
  near(S.lin(0, -0.1, 0.1), 50);
  near(S.lin(0.1, -0.1, 0.1), 100);
  near(S.lin(0.5, -0.1, 0.1), 100);
  near(S.lin(-0.5, -0.1, 0.1), 0);
  // VIX：越高越恐慌 → fear 端是大數
  near(S.lin(0.5, 0.5, -0.3), 0);
  near(S.lin(-0.3, 0.5, -0.3), 100);
});

test("zoneOf：照 CNN 分區 — 0–25 極度恐慌 / 25–45 恐慌 / 45–55 中性 / 55–75 貪婪 / 75–100 極度貪婪", () => {
  assert.strictEqual(S.zoneOf(10).key, "extreme_fear");
  assert.strictEqual(S.zoneOf(25).key, "extreme_fear");
  assert.strictEqual(S.zoneOf(25.1).key, "fear");
  assert.strictEqual(S.zoneOf(44).key, "fear");
  assert.strictEqual(S.zoneOf(50).key, "neutral");
  assert.strictEqual(S.zoneOf(60).key, "greed");
  assert.strictEqual(S.zoneOf(75).key, "extreme_greed");
  assert.strictEqual(S.zoneOf(null), null);
});

// ── 美股：自算恐懼貪婪 ──────────────────────────────────────────────────────
test("usGauge：五項都中性 (VIX 18) → 50；各項分數與平均都回傳", () => {
  const g = S.usGauge({
    spx: 100, spxMa125: 100, vix: 18, vixMa50: 18,
    spyRet20: 0.01, tltRet20: 0.01, hygRet20: 0.005, iefRet20: 0.005,
  });
  near(g.score, 50);
  assert.deepStrictEqual(g.parts.map((p) => p.key), ["momentum", "volatility", "vixLevel", "safeHaven", "junkBond"]);
});

test("usGauge：大漲 + VIX 低 + 股贏債 + 垃圾債強 → 貪婪；缺資料的項目略過不算", () => {
  const g = S.usGauge({ spx: 110, spxMa125: 100, vix: 14, vixMa50: 20, spyRet20: 0.06, tltRet20: -0.02 });
  assert.ok(g.score > 80, `score ${g.score}`);
  assert.strictEqual(g.parts.length, 4);
});

test("usGauge：VIX 絕對值 — ≥30 = 0 (好買點)、18 (長期中位數) = 50、≤12 (平靜盤底部) = 100，兩段線性", () => {
  const lv = (vix) => S.usGauge({ vix, vixMa50: vix }).parts.find((p) => p.key === "vixLevel");
  near(lv(30).score, 0);
  near(lv(45).score, 0);
  near(lv(24).score, 25);
  near(lv(18).score, 50);
  near(lv(15).score, 75);
  near(lv(12).score, 100);
  near(lv(9).score, 100);
  assert.strictEqual(lv(32).value, 32);
  assert.strictEqual(lv(32).unit, "level");
});

test("usGauge：只有 VIX、沒有 50 日均 → 絕對值那項照算", () => {
  const g = S.usGauge({ vix: 35 });
  assert.deepStrictEqual(g.parts.map((p) => p.key), ["vixLevel"]);
});

test("usGauge：全部缺 → null", () => {
  assert.strictEqual(S.usGauge({}), null);
});

// ── 台股：融資餘額 + 指數動能 ────────────────────────────────────────────────
test("twGauge：融資 20 日增 10% + 指數高於半年線 10% → 極度貪婪", () => {
  const g = S.twGauge({ twii: 110, twiiMa125: 100, marginNow: 110, marginPrev: 100 });
  near(g.score, 100);
});

test("twGauge：融資大減 (斷頭/去槓桿) → 恐慌", () => {
  const g = S.twGauge({ twii: 100, twiiMa125: 100, marginNow: 90, marginPrev: 100 });
  near(g.parts.find((p) => p.key === "margin").score, 0);
  near(g.score, 25);
});

// ── PTT 解析 ────────────────────────────────────────────────────────────────
const PTT_HTML = `
<div class="btn-group btn-group-paging">
  <a class="btn wide" href="/bbs/Stock/index10493.html">&lsaquo; 上頁</a>
</div>
<div class="r-ent">
  <div class="nrec"><span class="hl f1">爆</span></div>
  <div class="title"><a href="/bbs/Stock/M.1793716589.A.6C8.html">[新聞] 台積電法說 &amp; 展望</a></div>
</div>
<div class="r-ent">
  <div class="nrec"><span class="hl f3">X2</span></div>
  <div class="title"><a href="/bbs/Stock/M.1793700000.A.111.html">[標的] 某某 空</a></div>
</div>
<div class="r-ent">
  <div class="nrec"></div>
  <div class="title">(本文已被刪除) [abc]</div>
</div>
<div class="r-ent">
  <div class="nrec"><span class="hl f2">5</span></div>
  <div class="title"><a href="/bbs/Stock/M.1793600000.A.222.html">[閒聊] 2026/11/04 盤後閒聊</a></div>
</div>`;

test("parsePttIndex：標題、推文數 (爆=100、X2=-20、空白=0)、發文時間；跳過已刪除", () => {
  const { posts, prevPage } = S.parsePttIndex(PTT_HTML);
  assert.strictEqual(prevPage, "/bbs/Stock/index10493.html");
  assert.strictEqual(posts.length, 3);
  assert.deepStrictEqual(posts[0], {
    title: "[新聞] 台積電法說 & 展望",
    url: "https://www.ptt.cc/bbs/Stock/M.1793716589.A.6C8.html",
    push: 100,
    ts: 1793716589,
  });
  assert.strictEqual(posts[1].push, -20);
  assert.strictEqual(posts[2].push, 5);
});

test("parsePttPushes：抓 推/噓/→ 留言，統計推噓", () => {
  const html = `
<div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">a</span><span class="f3 push-content">: 噴爆</span></div>
<div class="push"><span class="f1 hl push-tag">噓 </span><span class="f3 hl push-userid">b</span><span class="f3 push-content">: 要崩了</span></div>
<div class="push"><span class="f1 hl push-tag">→ </span><span class="f3 hl push-userid">c</span><span class="f3 push-content">: 觀望</span></div>`;
  const r = S.parsePttPushes(html);
  assert.deepStrictEqual(r.counts, { up: 1, down: 1, neutral: 1 });
  assert.deepStrictEqual(r.lines, ["推 噴爆", "噓 要崩了", "→ 觀望"]);
});

// ── 合成 ────────────────────────────────────────────────────────────────────
test("combine：散戶 + 數據取平均；差 30 分以上標記背離", () => {
  const c = S.combine({ retail: 85, market: 45 });
  near(c.score, 65);
  assert.strictEqual(c.divergence, "retail_hotter");
  assert.strictEqual(S.combine({ retail: 30, market: 70 }).divergence, "retail_colder");
  assert.strictEqual(S.combine({ retail: 50, market: 60 }).divergence, null);
});

test("combine：只有一邊就用那一邊；兩邊都沒有 → null", () => {
  near(S.combine({ retail: null, market: 42 }).score, 42);
  assert.strictEqual(S.combine({ retail: null, market: null }), null);
});

// ── 極端推播判斷 (含遲滯，避免在 20 上下抖動時天天推) ──────────────────────────
test("alertDecision：進入極端區推一次，之後同一區不再推", () => {
  let r = S.alertDecision(15, null);
  assert.strictEqual(r.alert, "extreme_fear");
  assert.strictEqual(r.state, "extreme_fear");
  r = S.alertDecision(18, r.state);
  assert.strictEqual(r.alert, null);
  assert.strictEqual(r.state, "extreme_fear");
});

test("alertDecision：回到 35–65 才解除；在 25–35 之間仍維持狀態不重推", () => {
  assert.strictEqual(S.alertDecision(30, "extreme_fear").state, "extreme_fear");
  assert.strictEqual(S.alertDecision(40, "extreme_fear").state, null);
  assert.strictEqual(S.alertDecision(15, null).alert, "extreme_fear");
});

test("alertDecision：門檻是 25 / 75 (含)", () => {
  assert.strictEqual(S.alertDecision(25, null).alert, "extreme_fear");
  assert.strictEqual(S.alertDecision(25.5, null).alert, null);
  assert.strictEqual(S.alertDecision(75, null).alert, "extreme_greed");
});

test("alertDecision：從極度恐慌直接翻到極度貪婪 → 推", () => {
  assert.strictEqual(S.alertDecision(85, "extreme_fear").alert, "extreme_greed");
});

test("alertDecision：沒分數 → 不動狀態", () => {
  assert.deepStrictEqual(S.alertDecision(null, "extreme_greed"), { alert: null, state: "extreme_greed" });
});

test("parsePttIndex：置底文 (r-list-sep 之後) 不算 — 它們發文時間很舊，會讓翻頁提早停", () => {
  const html = PTT_HTML + `
<div class="r-list-sep"></div>
<div class="r-ent">
  <div class="nrec"><span class="hl f3">50</span></div>
  <div class="title"><a href="/bbs/Stock/M.1600000000.A.999.html">[公告] 板規</a></div>
</div>`;
  assert.strictEqual(S.parsePttIndex(html).posts.length, 3);
});

// ── VIX 突破 30 推播 ────────────────────────────────────────────────────────
test("vixAlertDecision：收盤 ≥30 推一次，之後在 30 上下抖不重推，回到 25 以下才重新武裝", () => {
  let r = S.vixAlertDecision(28, null);
  assert.strictEqual(r.alert, false);
  r = S.vixAlertDecision(31.2, r.state);
  assert.strictEqual(r.alert, true);
  r = S.vixAlertDecision(34, r.state);
  assert.strictEqual(r.alert, false, "還在 30 以上，不重推");
  r = S.vixAlertDecision(27, r.state);
  assert.strictEqual(r.alert, false);
  r = S.vixAlertDecision(30.5, r.state);
  assert.strictEqual(r.alert, false, "沒回到 25 以下，不算新的一次");
  r = S.vixAlertDecision(24, r.state);
  r = S.vixAlertDecision(30, r.state);
  assert.strictEqual(r.alert, true, "回到 25 以下後再突破 → 再推");
});

test("vixAlertDecision：沒資料 → 不推、狀態不變", () => {
  assert.deepStrictEqual(S.vixAlertDecision(null, "above"), { alert: false, state: "above" });
});
