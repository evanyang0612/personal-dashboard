/*
  lib/bot.js — Telegram 機器人核心：待辦、郵件按鈕、只理會本人 (假的 Telegram / server)
*/
const test = require("node:test");
const assert = require("node:assert");
const { createBot } = require("../lib/bot");
const LIVE = { order: {} }; // 交易設定在私人模組；核心用不到
const TD = require("../lib/todos");

const CHAT = "777";
const T0 = Date.parse("2026-11-25T00:30:00Z");

function harness({ price = 2235, cfgPatch = {}, plan, execOk = true } = {}) {
  const sent = [];
  const brokerAsked = [];
  const executed = [], cancelled = [];
  let evState = {};
  let todoSt = { items: [] }, todoFail = false;
  const mailItems = { "123": { id: "123", thrid: "1849000000000000000", from: "Schwab", fromAddr: "TraderAPI@schwab.com",
    subject: "Re: API", level: "red", summary: "帳號已解鎖", action: "重新登入", due: "2026-12-01", replied: true } };
  const muted = [], mailDone = [];
  const todoCalls = [];
  const marked = [];
  let priceFn = null;
  const evDefs = [];
  let state = { orders: [], killSwitch: false };
  const logs = [];
  let now = T0, n = 0;
  const cfg = { ...LIVE, order: { ...LIVE.order, ...cfgPatch } };
  const deps = {
    chatId: CHAT,
    tg: async (method, body) => { sent.push({ method, body }); return { message_id: 100 + sent.length }; },
    loadState: () => JSON.parse(JSON.stringify(state)),
    saveState: (s) => { state = s; },
    log: (e) => logs.push(e),
    getPlan: async () => plan || {
      budget: { twd: 32.846, twCashUSD: 180000, usCashUSD: 300000 },
      portfolio: { totalUSD: 1_000_000 },
      tw: { tranches: [{ key: "tw1", n: 1, ok: true, legs: [{ symbol: "2330.TW", amountUSD: 5500, priceUSD: 68.03, shares: 81, orders: 1 }] }], vturn: [] },
      us: { tranches: [], vturn: [] },
    },
    getPrice: async (sym) => (priceFn ? priceFn(sym) : price),
    markDone: async (key) => { marked.push(key); },
    getHoldingsQty: async () => 2000,
    cfg: () => cfg,
    now: () => now,
    dayOf: (t) => new Date(t).toISOString().slice(0, 10),
    newId: () => `o${++n}`,
    execute: async (o) => { executed.push(o); return execOk ? { ok: true, result: { ord_no: "A0001", stock_no: "0050" } } : { ok: false, error: "AGA0002: Invalid IP" }; },
    cancel: async (o) => { cancelled.push(o); return { ok: true, result: { ret_code: "000000" } }; },
    eventDefs: () => evDefs,
    loadEvents: () => evState,
    saveEvents: (x) => { evState = x; },
    mailItem: (id) => mailItems[id] || null,
    muteSender: (addr) => { muted.push(addr); },
    mailDone: async (id) => { mailDone.push(id); },
    // 假的 /api/todos：用 lib/todos 在記憶體裡跑
    todoApi: async (method, body) => {
      if (todoFail) throw new Error("server 沒開");
      const today = "2026-11-25";
      if (method === "POST") {
        if (body.action === "add") todoSt = TD.add(todoSt, TD.parseTodo(body.text, today), { now, newId: () => `t${++n}` });
        if (body.action === "done") todoSt = TD.complete(todoSt, body.id, now);
        if (body.action === "snooze") todoSt = TD.snooze(todoSt, body.id, today, body.days || 1);
        if (body.action === "progress") todoSt = TD.setProgress(todoSt, body.id, body.progress);
        todoCalls.push(body);
        const added = body.action === "add" ? todoSt.items[todoSt.items.length - 1] : null;
        return { status: "ok", today, items: todoSt.items, added };
      }
      return { status: "ok", today, items: todoSt.items || [] };
    },
    brokerOrders: async (broker) => { brokerAsked.push(broker); return { ok: true, result: [{ ord_no: "A0001", stock_no: "0050", user_def: "o1" }] }; },
  };
  const bot = createBot(deps);
  const msg = (text, from = CHAT) => ({ update_id: 1, message: { message_id: 1, chat: { id: Number(from) }, from: { id: Number(from) }, text } });
  const tap = (data, from = CHAT) => ({ update_id: 2, callback_query: { id: "q", data, from: { id: Number(from) }, message: { message_id: 101, chat: { id: Number(from) } } } });
  return { mailDone, muted, todoCalls, todoState: () => todoSt, failTodos: () => { todoFail = true; }, bot, sent, brokerAsked, logs, msg, tap, executed, cancelled, marked, setPrice: (f) => { priceFn = f; }, evState: () => evState, state: () => state, advance: (ms) => { now += ms; } };
}

const texts = (h) => h.sent.filter((s) => s.method !== "answerCallbackQuery").map((s) => s.body.text).join("\n---\n");

test("不是本人 (chat id 不同) → 完全不理、不回應", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.msg("/plan", "999"));
  await h.bot.handleUpdate(h.tap("c:o1", "999"));
  assert.strictEqual(h.sent.length, 0);
});

test("/todo 明天 換匯 → 加進待辦，回覆含截止日", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.msg("/todo 明天 換匯第 2 批"));
  assert.deepStrictEqual(h.todoCalls, [{ action: "add", text: "明天 換匯第 2 批" }]);
  assert.match(texts(h), /已加入/);
  assert.match(texts(h), /換匯第 2 批（明天）/);
});

test("/todos (或沒內容的 /todo) → 列出未完成，每項有 完成 / 延後 按鈕；沒有就說沒有", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.msg("/todos"));
  assert.match(texts(h), /沒有待辦/);
  await h.bot.handleUpdate(h.msg("/todo 週五 問會計師"));
  await h.bot.handleUpdate(h.msg("/todo 補玉山餘額"));
  h.sent.length = 0;
  await h.bot.handleUpdate(h.msg("/todo"));
  const m = h.sent.find((x) => x.body.reply_markup);
  assert.match(m.body.text, /1\. 問會計師（11\/27）/);
  assert.match(m.body.text, /2\. 補玉山餘額/);
  const [id1, id2] = h.todoState().items.map((x) => x.id);
  assert.deepStrictEqual(m.body.reply_markup.inline_keyboard.map((r) => r.map((b) => b.callback_data)),
    [[`td:${id1}`, `tp:${id1}`, `tz:${id1}`], [`td:${id2}`, `tp:${id2}`, `tz:${id2}`]]);
});

test("按 完成 / 延後 → 改待辦，原訊息更新成新的清單", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.msg("/todo 明天 A"));
  await h.bot.handleUpdate(h.msg("/todo B"));
  const [a, b] = h.todoState().items;
  await h.bot.handleUpdate(h.tap(`tz:${a.id}`));
  assert.strictEqual(h.todoState().items[0].due, "2026-11-27");
  await h.bot.handleUpdate(h.tap(`td:${b.id}`));
  assert.strictEqual(h.todoState().items[1].status, "done");
  const last = h.sent.filter((x) => x.method === "editMessageText").pop();
  assert.match(last.body.text, /A（11\/27）/);
  assert.doesNotMatch(last.body.text, /B/);
});

test("待辦 API 失敗 → 回錯誤訊息，不會讓機器人掛掉", async () => {
  const h = harness();
  h.failTodos();
  await h.bot.handleUpdate(h.msg("/todo 明天 A"));
  assert.match(texts(h), /⚠️ 待辦.*server 沒開/);
});

test("/todos 依分類分組：📈 投資 在前、🏠 生活 在後，編號連續、按鈕對應", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.msg("/todo 生活 日本轉職"));
  await h.bot.handleUpdate(h.msg("/todo 換匯"));
  h.sent.length = 0;
  await h.bot.handleUpdate(h.msg("/todos"));
  const m = h.sent.find((x) => x.body.reply_markup);
  assert.match(m.body.text, /📈 投資[\s\S]*1\. 換匯[\s\S]*🏠 生活[\s\S]*2\. 🏠 日本轉職/);
  const life = h.todoState().items.find((x) => x.title === "日本轉職");
  assert.deepStrictEqual(m.body.reply_markup.inline_keyboard[1].map((b) => b.callback_data), [`td:${life.id}`, `tp:${life.id}`, `tz:${life.id}`]);
});

// ── 郵件通知的按鈕 ──
test("郵件 📌 加到待辦 (mt:<id>) → 用摘要 / 期限新增待辦，訊息改成已加入、拿掉按鈕", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.tap("mt:123"));
  assert.deepStrictEqual(h.todoCalls, [{ action: "add", text: "生活 2026-12-01 重新登入（Schwab）" }]);
  const e = h.sent.filter((x) => x.method === "editMessageText").pop();
  assert.match(e.body.text, /📌 已加到待辦/);
  assert.strictEqual(e.body.reply_markup, undefined);
  assert.deepStrictEqual(h.mailDone, ["123"]); // 加到待辦 = 郵件這邊算處理掉了
});

test("郵件 🔕 不重要 (mm:<id>) → 寄件人加進靜音清單 (小寫)，訊息註明", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.tap("mm:123"));
  assert.deepStrictEqual(h.muted, ["traderapi@schwab.com"]);
  assert.match(h.sent.filter((x) => x.method === "editMessageText").pop().body.text, /🔕 之後 traderapi@schwab\.com 的信不會再通知/);
});

test("郵件按鈕找不到那封信 (超過 14 天被清掉) → 告訴你，不會出錯", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.tap("mt:999"));
  assert.match(texts(h), /找不到這封信/);
  assert.deepStrictEqual(h.todoCalls, []);
});

test("郵件 ✅ 已處理 (md:<id>) → 標已處理，訊息註明、拿掉按鈕", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.tap("md:123"));
  assert.deepStrictEqual(h.mailDone, ["123"]);
  const e = h.sent.filter((x) => x.method === "editMessageText").pop();
  assert.match(e.body.text, /✅ 已處理/);
  assert.strictEqual(e.body.reply_markup, undefined);
});

test("按 ▶ (tp:<id>) → 切成進行中、清單標 🔵、按鈕變 ⏸；再按一次改回", async () => {
  const h = harness();
  await h.bot.handleUpdate(h.msg("/todo 寫履歷"));
  const id = h.todoState().items[0].id;
  await h.bot.handleUpdate(h.tap(`tp:${id}`));
  assert.strictEqual(h.todoState().items[0].progress, "doing");
  const e = h.sent.filter((x) => x.method === "editMessageText").pop();
  assert.match(e.body.text, /🔵 寫履歷/);
  assert.strictEqual(e.body.reply_markup.inline_keyboard[0][1].text, "⏸ 1");
  await h.bot.handleUpdate(h.tap(`tp:${id}`));
  assert.strictEqual(h.todoState().items[0].progress, "todo");
});
