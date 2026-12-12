/*
  lib/todos.js — 待辦 (Telegram /todo、面板待辦卡、自動待辦)
*/
const test = require("node:test");
const assert = require("node:assert");
const T = require("../lib/todos");

const TODAY = "2026-11-25"; // 星期三
let n = 0;
const newId = () => `id${++n}`;
const NOW = Date.parse("2026-11-25T03:00:00Z");

// ── parseTodo ──
test("parseTodo：沒有日期 → 整段當標題", () => {
  assert.deepStrictEqual(T.parseTodo("問會計師 日本海外所得", TODAY), { title: "問會計師 日本海外所得", due: null, list: "invest" });
});

test("parseTodo：今天 / 明天 / 後天", () => {
  assert.deepStrictEqual(T.parseTodo("今天 補玉山餘額", TODAY), { title: "補玉山餘額", due: "2026-11-25", list: "invest" });
  assert.strictEqual(T.parseTodo("明天 換匯", TODAY).due, "2026-11-26");
  assert.strictEqual(T.parseTodo("後天 換匯", TODAY).due, "2026-11-27");
});

test("parseTodo：週X / 星期X / 禮拜X → 下一個那天 (今天就是那天則是下週)", () => {
  assert.strictEqual(T.parseTodo("週五 問會計師", TODAY).due, "2026-11-27");
  assert.strictEqual(T.parseTodo("星期一 x", TODAY).due, "2026-11-30");
  assert.strictEqual(T.parseTodo("禮拜日 x", TODAY).due, "2026-11-29");
  assert.strictEqual(T.parseTodo("週三 x", TODAY).due, "2026-12-02");
  assert.strictEqual(T.parseTodo("週天 x", TODAY).due, "2026-11-29");
});

test("parseTodo：M/D (已過就是明年)、YYYY-MM-DD", () => {
  assert.deepStrictEqual(T.parseTodo("12/4 台股第1批", TODAY), { title: "台股第1批", due: "2026-12-04", list: "invest" });
  assert.strictEqual(T.parseTodo("1/15 年度檢討", TODAY).due, "2027-01-15");
  assert.strictEqual(T.parseTodo("11/25 今天的", TODAY).due, "2026-11-25");
  assert.strictEqual(T.parseTodo("2027-03-01 報稅", TODAY).due, "2027-03-01");
  assert.deepStrictEqual(T.parseTodo("2/30 x", TODAY), { title: "2/30 x", due: null, list: "invest" }); // 不合法日期不當日期
});

test("parseTodo：只有日期、沒有標題 → 錯誤", () => {
  assert.throws(() => T.parseTodo("明天", TODAY), /內容/);
  assert.throws(() => T.parseTodo("   ", TODAY), /內容/);
});

// ── 新增 / 完成 / 延後 ──
test("add / complete / snooze / reopen", () => {
  let st = T.add({}, { title: "A", due: "2026-11-26" }, { now: NOW, newId });
  const id = st.items[0].id;
  assert.strictEqual(st.items[0].status, "open");
  assert.strictEqual(st.items[0].source, "user");
  st = T.snooze(st, id, TODAY, 1);
  assert.strictEqual(st.items[0].due, "2026-11-27"); // 從原本截止日往後
  st = T.complete(st, id, NOW);
  assert.strictEqual(st.items[0].status, "done");
  assert.strictEqual(st.items[0].doneAt, NOW);
  st = T.reopen(st, id);
  assert.strictEqual(st.items[0].status, "open");
  assert.throws(() => T.complete(st, "nope", NOW), /找不到/);
});

test("snooze：沒有截止日或已逾期 → 從今天往後", () => {
  let st = T.add({}, { title: "A", due: null }, { now: NOW, newId });
  st = T.snooze(st, st.items[0].id, TODAY, 1);
  assert.strictEqual(st.items[0].due, "2026-11-26");
  st = T.add({}, { title: "B", due: "2026-11-20" }, { now: NOW, newId });
  st = T.snooze(st, st.items[0].id, TODAY, 1);
  assert.strictEqual(st.items[0].due, "2026-11-26");
});

test("add：標題太長截斷、空標題擋下", () => {
  const st = T.add({}, { title: "x".repeat(500) }, { now: NOW, newId });
  assert.strictEqual(st.items[0].title.length, 200);
  assert.throws(() => T.add({}, { title: "  " }, { now: NOW, newId }), /內容/);
});

// ── 排序 / 分組 ──
test("openSorted：逾期 → 今天 → 之後 (依日期) → 沒日期；buckets 分組", () => {
  let st = {};
  for (const [title, due] of [["沒日期", null], ["下週", "2026-12-02"], ["逾期", "2026-11-20"], ["今天", "2026-11-25"], ["明天", "2026-11-26"]]) {
    st = T.add(st, { title, due }, { now: NOW, newId });
  }
  st = T.complete(st, st.items.find((x) => x.title === "明天").id, NOW);
  assert.deepStrictEqual(T.openSorted(st).map((x) => x.title), ["逾期", "今天", "下週", "沒日期"]);
  const b = T.buckets(st, TODAY);
  assert.deepStrictEqual(b.overdue.map((x) => x.title), ["逾期"]);
  assert.deepStrictEqual(b.today.map((x) => x.title), ["今天"]);
  assert.deepStrictEqual(b.later.map((x) => x.title), ["下週", "沒日期"]);
});

// ── 自動待辦 ──
test("syncAuto：新出現的建立、條件消失的自動完成、標題 / 截止日跟著更新", () => {
  let st = T.add({}, { title: "自己的", due: null }, { now: NOW, newId });
  st = T.syncAuto(st, [{ key: "plan:tw1:20261120", title: "台股第 1 批", due: "2026-12-04" },
    { key: "scorecard", title: "3 檔該檢查", due: null }], { now: NOW, newId });
  assert.strictEqual(st.items.filter((x) => x.source === "auto").length, 2);

  st = T.syncAuto(st, [{ key: "scorecard", title: "2 檔該檢查", due: null }], { now: NOW + 1, newId });
  const tw1 = st.items.find((x) => x.key === "plan:tw1:20261120");
  assert.strictEqual(tw1.status, "done");
  assert.strictEqual(tw1.doneBy, "auto");
  assert.strictEqual(st.items.find((x) => x.key === "scorecard").title, "2 檔該檢查");
  assert.strictEqual(st.items.find((x) => x.title === "自己的").status, "open"); // 自己加的不受影響
});

test("syncAuto：你手動完成的，條件還在也不會再冒出來；條件換了新 key 才是新待辦", () => {
  let st = T.syncAuto({}, [{ key: "plan:tw1:20261120", title: "台股第 1 批", due: null }], { now: NOW, newId });
  st = T.complete(st, st.items[0].id, NOW);
  st = T.syncAuto(st, [{ key: "plan:tw1:20261120", title: "台股第 1 批", due: null }], { now: NOW, newId });
  assert.strictEqual(st.items.length, 1);
  assert.strictEqual(st.items[0].status, "done");
  st = T.syncAuto(st, [{ key: "plan:tw1:20270301", title: "台股第 1 批", due: null }], { now: NOW, newId });
  assert.strictEqual(T.openSorted(st).length, 1);
});

test("prune：完成超過 30 天的清掉，未完成的保留", () => {
  let st = T.add({}, { title: "舊的", due: null }, { now: NOW, newId });
  st = T.add(st, { title: "還沒做", due: null }, { now: NOW, newId });
  st = T.complete(st, st.items[0].id, NOW - 31 * 86400000);
  st = T.prune(st, NOW);
  assert.deepStrictEqual(st.items.map((x) => x.title), ["還沒做"]);
});

// ── 自動待辦來源 ──
test("autoItems：Schwab 授權快到期 / 過期 → 待辦；正常、沒有資料 → 沒有", () => {
  assert.deepStrictEqual(T.autoItems({ schwab: { status: "expiring", daysLeft: 1.4 }, today: TODAY }),
    [{ key: "schwab-token", title: "Schwab 授權約 1 天後到期：重新授權", due: "2026-11-26" }]);
  assert.deepStrictEqual(T.autoItems({ schwab: { status: "expired", daysLeft: -1 }, today: TODAY }),
    [{ key: "schwab-token", title: "Schwab 授權已過期：重新授權", due: TODAY }]);
  assert.deepStrictEqual(T.autoItems({ schwab: { status: "ok", daysLeft: 5 }, today: TODAY }), []);
  assert.deepStrictEqual(T.autoItems({ today: TODAY }), []);
});

test("reminderText：只列逾期和今天；都沒有回空字串", () => {
  let st = {};
  st = T.add(st, { title: "逾期 <的>", due: "2026-11-24" }, { now: NOW, newId });
  st = T.add(st, { title: "今天的", due: TODAY }, { now: NOW, newId });
  st = T.add(st, { title: "之後的", due: "2026-12-01" }, { now: NOW, newId });
  const txt = T.reminderText(st, TODAY);
  assert.match(txt, /📌/);
  assert.match(txt, /逾期 &lt;的&gt;（逾期 11\/24）/);
  assert.match(txt, /今天的/);
  assert.doesNotMatch(txt, /之後的/);
  assert.strictEqual(T.reminderText({}, TODAY), "");
});

test("itemLine：日期標示 (逾期 / 今天 / 明天 / 日期)", () => {
  const it = (due) => ({ title: "X", due, source: "user" });
  assert.strictEqual(T.itemLine(it("2026-11-24"), TODAY), "⚠️ X（逾期 11/24）");
  assert.strictEqual(T.itemLine(it(TODAY), TODAY), "X（今天）");
  assert.strictEqual(T.itemLine(it("2026-11-26"), TODAY), "X（明天）");
  assert.strictEqual(T.itemLine(it("2026-12-04"), TODAY), "X（12/4）");
  assert.strictEqual(T.itemLine(it(null), TODAY), "X");
  assert.strictEqual(T.itemLine({ ...it(null), source: "auto" }, TODAY), "🤖 X");
});

// ── 分類：投資 / 生活 ──
test("parseTodo：開頭「生活」/「投資」決定分類，可以接日期；沒寫 = 投資", () => {
  assert.deepStrictEqual(T.parseTodo("生活 週五 訂機票", TODAY), { title: "訂機票", due: "2026-11-27", list: "life" });
  assert.deepStrictEqual(T.parseTodo("生活 日本轉職", TODAY), { title: "日本轉職", due: null, list: "life" });
  assert.deepStrictEqual(T.parseTodo("投資 明天 換匯", TODAY), { title: "換匯", due: "2026-11-26", list: "invest" });
  assert.throws(() => T.parseTodo("生活 明天", TODAY), /內容/);
});

test("add 存分類 (預設投資)；舊資料沒有 list 的當投資；groups 依分類分開、各自排序", () => {
  let st = T.add({}, { title: "A", due: null, list: "life" }, { now: NOW, newId });
  st = T.add(st, { title: "B", due: "2026-11-30" }, { now: NOW, newId });
  st = { items: [...st.items, { id: "old", title: "舊的", due: "2026-11-26", status: "open", source: "user" }] };
  st = T.syncAuto(st, [{ key: "k", title: "自動", due: null }], { now: NOW, newId });
  assert.strictEqual(st.items[0].list, "life");
  assert.strictEqual(st.items[1].list, "invest");
  const g = T.groups(st);
  assert.deepStrictEqual(g.map((x) => [x.list, x.items.map((i) => i.title)]),
    [["invest", ["舊的", "B", "自動"]], ["life", ["A"]]]);
});

test("itemLine：生活的加 🏠", () => {
  assert.strictEqual(T.itemLine({ title: "X", due: null, source: "user", list: "life" }, TODAY), "🏠 X");
});

test("edit：改內容 / 日期 / 分類；沒給的欄位不動；空內容、壞日期、自動建立的擋下", () => {
  let st = T.add({}, { title: "訂機票", due: "2026-11-27", list: "life" }, { now: NOW, newId });
  const id = st.items[0].id;
  st = T.edit(st, id, { title: "  訂去台北的機票  " });
  assert.deepStrictEqual([st.items[0].title, st.items[0].due, st.items[0].list], ["訂去台北的機票", "2026-11-27", "life"]);
  st = T.edit(st, id, { due: "2026-12-01", list: "invest" });
  assert.deepStrictEqual([st.items[0].due, st.items[0].list], ["2026-12-01", "invest"]);
  st = T.edit(st, id, { due: null });
  assert.strictEqual(st.items[0].due, null);
  assert.throws(() => T.edit(st, id, { title: "  " }), /內容/);
  assert.throws(() => T.edit(st, id, { due: "2026-02-30" }), /日期/);
  assert.throws(() => T.edit(st, id, { list: "hobby" }), /分類/);
  assert.throws(() => T.edit(st, "nope", { title: "x" }), /找不到/);
  const auto = T.syncAuto({}, [{ key: "k", title: "自動", due: null }], { now: NOW, newId });
  assert.throws(() => T.edit(auto, auto.items[0].id, { title: "改" }), /自動/);
});

test("setProgress：尚未進行 ↔ 進行中；完成的不能設；不合法的值擋下", () => {
  let st = T.add({}, { title: "A", due: null }, { now: NOW, newId });
  const id = st.items[0].id;
  assert.strictEqual(T.progressOf(st.items[0]), "todo"); // 沒設 = 尚未進行
  st = T.setProgress(st, id, "doing");
  assert.strictEqual(st.items[0].progress, "doing");
  st = T.setProgress(st, id, "todo");
  assert.strictEqual(T.progressOf(st.items[0]), "todo");
  assert.throws(() => T.setProgress(st, id, "paused"), /狀態/);
  st = T.complete(st, id, NOW);
  assert.throws(() => T.setProgress(st, id, "doing"), /完成/);
});

test("openSorted：同一組裡進行中的排前面，其次照日期", () => {
  let st = {};
  for (const [title, due] of [["早", "2026-11-26"], ["晚", "2026-12-10"], ["沒日期", null]]) st = T.add(st, { title, due }, { now: NOW, newId });
  st = T.setProgress(st, st.items.find((x) => x.title === "晚").id, "doing");
  st = T.setProgress(st, st.items.find((x) => x.title === "沒日期").id, "doing");
  assert.deepStrictEqual(T.openSorted(st).map((x) => x.title), ["晚", "沒日期", "早"]);
});

test("syncAuto：自動待辦的進行中狀態不會被同步蓋掉", () => {
  let st = T.syncAuto({}, [{ key: "k", title: "舊", due: null }], { now: NOW, newId });
  st = T.setProgress(st, st.items[0].id, "doing");
  st = T.syncAuto(st, [{ key: "k", title: "新", due: "2026-12-01" }], { now: NOW, newId });
  assert.deepStrictEqual([st.items[0].title, st.items[0].progress], ["新", "doing"]);
});

test("itemLine：進行中加 🔵", () => {
  assert.strictEqual(T.itemLine({ title: "X", due: null, source: "user", progress: "doing" }, TODAY), "🔵 X");
});

// ── 分類：工作 (工程師工作用) ──
test("工作分類：parseTodo 開頭「工作」、add/edit 接受 work、groups 排在投資和生活之後、itemLine 加 💻", () => {
  assert.deepStrictEqual(T.parseTodo("工作 明天 review PR", TODAY), { title: "review PR", due: "2026-11-26", list: "work" });
  let st = T.add({}, { title: "寫 migration", due: null, list: "work" }, { now: NOW, newId });
  st = T.add(st, { title: "訂機票", due: null, list: "life" }, { now: NOW, newId });
  st = T.add(st, { title: "換匯", due: null }, { now: NOW, newId });
  assert.strictEqual(st.items[0].list, "work");
  assert.deepStrictEqual(T.groups(st).map((g) => [g.list, g.name]),
    [["invest", "📈 投資"], ["life", "🏠 生活"], ["work", "💻 工作"]]);
  st = T.edit(st, st.items[1].id, { list: "work" });
  assert.strictEqual(st.items[1].list, "work");
  assert.throws(() => T.edit(st, st.items[1].id, { list: "xx" }), /分類/);
  assert.strictEqual(T.itemLine({ title: "X", due: null, source: "user", list: "work" }, TODAY), "💻 X");
});

test("parseTodo 第三個參數 = 預設分類 (面板選單)；開頭有寫分類的照寫的；不合法的預設當投資", () => {
  assert.strictEqual(T.parseTodo("review PR", TODAY, "work").list, "work");
  assert.strictEqual(T.parseTodo("生活 訂機票", TODAY, "work").list, "life");
  assert.strictEqual(T.parseTodo("換匯", TODAY, "xx").list, "invest");
});

// ── 截止日提醒 (一週前、三天前、當天 → Telegram) ──
test("dueReminders：到了 7 / 3 / 0 天前各提醒一次；一次只發最近的那個；已完成、沒期限、逾期的不發", () => {
  const mk = (id, due, o = {}) => ({ id, title: id, due, status: "open", source: "user", ...o });
  const st = { items: [
    mk("w", "2026-12-02"),               // 7 天後 → 一週前
    mk("t", "2026-11-28"),               // 3 天後 → 三天前
    mk("d", "2026-11-25"),               // 今天
    mk("five", "2026-11-30"),            // 5 天後 → 已過一週前的點 → 補發一週前那次
    mk("two", "2026-11-27"),             // 2 天後 (剛設) → 只發三天前那次，不會連一週前一起發
    mk("far", "2026-12-20"), mk("none", null), mk("late", "2026-11-20"),
    mk("done", "2026-11-28", { status: "done" }),
    mk("sent", "2026-11-28", { reminded: [7, 3] }),
  ] };
  const r = T.dueReminders(st, TODAY);
  assert.deepStrictEqual(r.map((x) => [x.id, x.offset, x.daysLeft]),
    [["w", 7, 7], ["t", 3, 3], ["d", 0, 0], ["five", 7, 5], ["two", 3, 2]]);
});

test("markReminded：記下這次 (以及更早的點，不會再補發)；改期限會重新算", () => {
  let st = T.add({}, { title: "繳稅", due: "2026-11-27" }, { now: NOW, newId });
  const id = st.items[0].id;
  st = T.markReminded(st, id, 3);
  assert.deepStrictEqual(st.items[0].reminded, [7, 3]);
  assert.deepStrictEqual(T.dueReminders(st, TODAY), []);
  assert.deepStrictEqual(T.dueReminders(st, "2026-11-27").map((x) => x.offset), [0]);
  st = T.edit(st, id, { due: "2026-12-10" });
  assert.strictEqual(st.items[0].reminded, undefined);
});

test("dueReminderText：Telegram 訊息寫幾天後、哪天到期", () => {
  const x = { id: "a", title: "繳 <住民税>", due: "2026-12-02", list: "life" };
  assert.match(T.dueReminderText(x, 7), /⏰ 待辦還有 7 天到期（12\/2）/);
  assert.match(T.dueReminderText(x, 7), /繳 &lt;住民税&gt;/);
  assert.match(T.dueReminderText({ ...x, due: TODAY }, 0), /⏰ 待辦今天到期/);
});
