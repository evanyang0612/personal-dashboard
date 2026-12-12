/*
  lib/mail.js — 重要郵件通知 (分級、規則、整理時段、排版)
*/
const test = require("node:test");
const assert = require("node:assert");
const M = require("../lib/mail");

const mail = (o = {}) => ({
  id: "m1", thrid: "1849000000000000000", from: "Schwab API Support", fromAddr: "TraderAPI@Schwab.com",
  subject: "Re: Trader API account locked", date: Date.parse("2026-11-25T02:00:00Z"), replied: false, text: "...", ...o,
});
const cls = (o = {}) => ({ id: "m1", level: "yellow", summary: "Schwab 回覆", action: "", due: null, ...o });

test("level：回覆你寄出的信 (同一串有你寄的) 一律 🔴，就算模型說不重要", () => {
  assert.strictEqual(M.level(mail({ replied: true }), cls({ level: "gray" }), {}), "red");
});

test("level：寄件人規則 — important 升 🔴、mute 降 ⚪；可以寫整個網域 (@xxx)；大小寫不分", () => {
  const rules = { important: ["@isa.go.jp"], mute: ["traderapi@schwab.com", "@promo.example.com"] };
  assert.strictEqual(M.level(mail({ fromAddr: "info@ISA.go.jp" }), cls({ level: "gray" }), rules), "red");
  assert.strictEqual(M.level(mail(), cls({ level: "red" }), rules), "gray");
  assert.strictEqual(M.level(mail({ fromAddr: "a@promo.example.com" }), cls({ level: "yellow" }), rules), "gray");
  // 你自己回過的信，就算寄件人被靜音也要通知
  assert.strictEqual(M.level(mail({ replied: true }), cls({ level: "gray" }), rules), "red");
});

test("level：沒有規則就照模型；模型回奇怪的值當 🟡", () => {
  assert.strictEqual(M.level(mail(), cls({ level: "red" }), {}), "red");
  assert.strictEqual(M.level(mail(), cls({ level: "gray" }), {}), "gray");
  assert.strictEqual(M.level(mail(), cls({ level: "???" }), {}), "yellow");
  assert.strictEqual(M.level(mail(), null, {}), "yellow"); // 模型漏判 → 寧可多報
});

test("addRule：加進 important / mute，同一個寄件人只會在一邊", () => {
  let r = M.addRule({}, "mute", "News@Shop.com");
  assert.deepStrictEqual(r, { important: [], mute: ["news@shop.com"] });
  r = M.addRule(r, "important", "news@shop.com");
  assert.deepStrictEqual(r, { important: ["news@shop.com"], mute: [] });
  r = M.addRule(r, "important", "news@shop.com");
  assert.deepStrictEqual(r.important, ["news@shop.com"]);
});

test("digestSlot：(時段可設，這裡測 08:00 / 18:00) 過了而且上次整理在那之前 → 該整理；回傳那個時段", () => {
  const t = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime(); // 本機時區
  assert.strictEqual(M.digestSlot(t(25, 7, 30), t(25, 8, 10)), t(25, 8));
  assert.strictEqual(M.digestSlot(t(25, 8, 10), t(25, 9, 0)), null);
  assert.strictEqual(M.digestSlot(t(25, 8, 10), t(25, 18, 5)), t(25, 18));
  assert.strictEqual(M.digestSlot(t(24, 18, 5), t(25, 7, 0)), null);
  // Mac 睡了一整晚：醒來只補最近的一次，不會連推兩則
  assert.strictEqual(M.digestSlot(t(24, 7, 0), t(25, 8, 30)), t(25, 8));
  // 第一次跑 (沒有紀錄) 不補
  assert.strictEqual(M.digestSlot(null, t(25, 8, 30)), null);
  // 預設一天只整理一次 (08:00)
  assert.strictEqual(M.digestSlot(t(25, 8, 10), t(25, 18, 5)), t(25, 18));
  assert.strictEqual(M.digestSlot(t(25, 8, 10), t(25, 23, 0), M.DIGEST_HOURS), null);
  assert.deepStrictEqual(M.DIGEST_HOURS, [8]);
});

test("gmailLink：thread id (十進位) → Gmail 網頁連結 (十六進位)", () => {
  assert.strictEqual(M.gmailLink("1849000000000000000"), "https://mail.google.com/mail/u/0/#all/19a8f7b41db28000");
});

test("alertText：🔴 通知 — 寄件人、主旨、摘要、要做什麼、期限、回覆標記，HTML 跳脫", () => {
  const it = { ...mail({ replied: true, subject: "Re: <API>" }), level: "red", summary: "帳號已解鎖", action: "重新登入開發者網站", due: "2026-12-01" };
  const txt = M.alertText(it);
  assert.match(txt, /🔴/);
  assert.match(txt, /Schwab API Support/);
  assert.match(txt, /Re: &lt;API&gt;/);
  assert.match(txt, /帳號已解鎖/);
  assert.match(txt, /👉 重新登入開發者網站/);
  assert.match(txt, /期限 12\/1/);
  assert.match(txt, /↩️ 你寄過信給對方/);
  assert.match(txt, /href="https:\/\/mail\.google\.com/);
});

test("digestText：每天一則 — 🔴 要處理在前 (附要做的事、期限)，🟡 在後；⚪ 不列；沒有就回空字串", () => {
  const items = [
    { ...mail({ id: "a", subject: "包裹已出貨", date: 2 }), level: "yellow", summary: "Amazon 出貨" },
    { ...mail({ id: "b", subject: "促銷", date: 3 }), level: "gray", summary: "廣告" },
    { ...mail({ id: "c", subject: "對帳單", date: 1 }), level: "yellow", summary: "玉山 11 月對帳單" },
    { ...mail({ id: "d", subject: "面談", date: 4 }), level: "red", summary: "BLOOMTECH 邀面談", action: "回覆面談時間", due: "2026-12-15" },
  ];
  const txt = M.digestText(items);
  assert.match(txt, /📧 今天的郵件（3 封）/);
  assert.match(txt, /🔴 要處理（1）/);
  assert.match(txt, /👉 回覆面談時間（期限 12\/15）/);
  assert.match(txt, /🟡 值得知道（2）/);
  assert.ok(txt.indexOf("BLOOMTECH") < txt.indexOf("玉山"));
  assert.ok(txt.indexOf("玉山") < txt.indexOf("Amazon"));
  assert.doesNotMatch(txt, /廣告/);
  assert.strictEqual(M.digestText([items[1]]), "");
});

test("pushNow：只有「你寄過信給對方」的回信馬上推，其他都等每天的整理", () => {
  assert.strictEqual(M.pushNow({ level: "red", replied: true }), true);
  assert.strictEqual(M.pushNow({ level: "red", replied: false }), false);
  assert.strictEqual(M.pushNow({ level: "yellow" }), false);
});

test("handledAt：整理推出去 (或馬上推) 的信自動算已處理，不用一封一封按", () => {
  assert.strictEqual(M.handledAt({ id: "a" }, { a: 5 }), 5);
  assert.strictEqual(M.handledAt({ id: "a", digested: 7 }, {}), 7);
  assert.strictEqual(M.handledAt({ id: "a", notified: 9 }, {}), 9);
  assert.strictEqual(M.handledAt({ id: "a" }, {}), null);
});

test("userPrompt：每封信有編號、寄件人、主旨、內文 (截斷)；回覆標記告訴模型", () => {
  const p = M.userPrompt([mail({ text: "x".repeat(5000), replied: true })]);
  assert.match(p, /\[m1\]/);
  assert.match(p, /TraderAPI@Schwab.com/);
  assert.match(p, /你寄過信給對方/);
  assert.ok(p.length < 2500);
});

test("remember：已處理的 id 只留最近 3000 個；items 只留 14 天", () => {
  const now = Date.parse("2026-11-25T00:00:00Z");
  const st = { seen: Array.from({ length: 3000 }, (_, i) => `s${i}`), items: [{ id: "old", date: now - 15 * 86400000 }, { id: "new", date: now }] };
  const out = M.remember(st, ["x1", "x2"], [], now);
  assert.strictEqual(out.seen.length, 3000);
  assert.strictEqual(out.seen[2999], "x2");
  assert.deepStrictEqual(out.items.map((x) => x.id), ["new"]);
});

test("setHandled：標已處理 / 取消；只留還在 items 裡的 id", () => {
  let h = M.setHandled({}, "a", true, 100);
  h = M.setHandled(h, "b", true, 200);
  assert.deepStrictEqual(h, { a: 100, b: 200 });
  h = M.setHandled(h, "a", false, 300);
  assert.deepStrictEqual(h, { b: 200 });
  assert.deepStrictEqual(M.pruneHandled({ a: 1, b: 2, c: 3 }, [{ id: "b" }, { id: "c" }]), { b: 2, c: 3 });
});

test("byDay：依本機日期分天 (新的在前)；每天 🔴 🟡 ⚪ 分好、各自新的在前；top = 最重要的 3 件 (回信 > 有期限 > 其他 🔴)", () => {
  const at = (d, h) => new Date(2026, 11, d, h).getTime(); // 本機時區
  const it = (id, d, h, level, o = {}) => ({ id, date: at(d, h), level, summary: id, action: "", due: null, ...o });
  const items = [
    it("y1", 11, 9, "yellow"), it("g1", 11, 10, "gray"),
    it("r1", 12, 8, "red"), it("r2", 12, 9, "red", { due: "2026-12-14", action: "回覆" }),
    it("r3", 12, 10, "red", { replied: true }), it("r4", 12, 11, "red"), it("y2", 12, 12, "yellow"),
  ];
  const days = M.byDay(items);
  assert.deepStrictEqual(days.map((d) => d.date), ["2026-12-12", "2026-12-11"]);
  const d = days[0];
  assert.deepStrictEqual(d.red.map((x) => x.id), ["r4", "r3", "r2", "r1"]);
  assert.deepStrictEqual(d.yellow.map((x) => x.id), ["y2"]);
  assert.deepStrictEqual(d.top.map((x) => x.id), ["r3", "r2", "r4"]);
  assert.deepStrictEqual(days[1].top, []);
  assert.deepStrictEqual(days[1].gray.map((x) => x.id), ["g1"]);
});

test("level：自己操作產生的通知 (登入通知、驗證碼、OTP、確認信箱、申請受理) 主旨一看就知道 → ⚪，模型說 🔴 也一樣；回信例外", () => {
  for (const subject of ["マイナポータルにログインしました", "請回填信件驗證碼", "【ねんきんネット】ワンタイムパスワード",
    "【○○市】メールアドレスのご確認（住民票の写しのオンライン申請）", "○○市 住民票の写しのオンライン申請 申請受け付けのお知らせ",
    "Your verification code", "Fei，您的檔案姓名已被變更", "利用者登録を行いました",
    "「ねんきんネット（日本年金機構）」との連携を開始しました", "【Grafferアカウント】アカウント登録完了のご案内", "税務署からのお知らせ【メールアドレスのワンタイム認証確認】", "線上申辦案件成立"]) {
    assert.strictEqual(M.level(mail({ subject }), cls({ level: "red" })), "gray", subject);
  }
  assert.strictEqual(M.level(mail({ subject: "Re: 請回填信件驗證碼", replied: true }), cls({ level: "gray" })), "red");
  assert.strictEqual(M.level(mail({ subject: "【ご応募いただいた求人について/面談のご案内】" }), cls({ level: "red" })), "red");
});

test("level：沒用的自動通知 (自己的排程失敗、第三方授權、券商 FYI / 對帳單、行銷、外洩通知、應徵自動回信) → ⚪", () => {
  const noise = [
    ["notifications@github.com", "[someone/side-project] Run failed: NPB Odds Broadcast - main (05c82b0)"],
    ["no-reply@cron-job.org", "Cronjob failed: cpbl cronjob"],
    ["noreply-apps-scripts-notifications@google.com", "Summary of failures for Google Apps Script: 先發"],
    ["no-reply@accounts.google.com", "安全性快訊"],
    ["noreply-accounts@google.com", "您與「Cake」分享了部分 Google 帳戶資料"],
    ["donotreply@mail.schwab.com", "Updated third-party access preferences to your Schwab financial account data"],
    ["donotreply@interactivebrokers.com", "FYI: Changes in Analyst Ratings"],
    ["donotreply@email.interactivebrokers.com", "Cboe's Disclosure Notice (Binary Options)"],
    ["donotreply@interactivebrokers.com", "Monthly Activity Statement for November 2026"],
    ["Service@info.esunbank.com", "玉山網路銀行每日帳務訊息通知"],
    ["notifications@replit.com", "Action needed: keep your Replit personal projects"],
    ["sega_id@info.sega.jp", "【重要】委託先における個人情報流出に関するご報告とお詫び（SEGA ID）"],
    ["jobs-noreply@linkedin.com", "BLOOMTECH, Inc已查看您的應徵資料"],
    ["no-reply@ashbyhq.com", "Thank you for applying to Kraken!"],
  ];
  for (const [fromAddr, subject] of noise) assert.strictEqual(M.level(mail({ fromAddr, subject }), cls({ level: "red" })), "gray", subject);
  // 真的要處理的不受影響
  assert.strictEqual(M.level(mail({ fromAddr: "VisaRiskOversightandMonitoring@schwab.com", subject: "Suspicious Activity Notification" }), cls({ level: "red" })), "red");
  assert.strictEqual(M.level(mail({ fromAddr: "inmail-hit-reply@linkedin.com", subject: "面談のご案内" }), cls({ level: "red" })), "red");
});
