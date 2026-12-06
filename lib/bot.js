/*
  Telegram 機器人 — 核心 (外部依賴全部注入，方便測試)
  ===================================================
  scripts/bot.js 用 long polling 收 Telegram 更新，丟給 handleUpdate。
  只理會 TELEGRAM_CHAT_ID 本人，其他人一律忽略、不回應。

  核心指令：/todo [生活|工作] [日期] 內容 新增待辦 (日期：今天 / 明天 / 週五 / 12/4) · /todos 或 /todo 列出待辦 · /help
  核心按鈕 (callback_data)：
    td:<id>  = 待辦完成      tz:<id> = 待辦延後一天      tp:<id> = 待辦切換 進行中 / 尚未進行
    mt:<id>  = 重要郵件加到待辦   mm:<id> = 這個寄件人不重要 (之後降成 ⚪)   md:<id> = 已處理  (通知由 scripts/mail-watch.js 推)
  外掛：createBot(deps, [api => plugin])，api = { say, edit, keyboard }；plugin = { commands: Set, command(text, cmd),
        callbacks: { key: (id, msg) => … }, status(): string[], help: string[] }。
        交易外掛在 private/lib/trade-bot.js (開源版沒有)。

  deps: {
    tg(method, body)          Telegram Bot API
    chatId                    允許的 chat id (字串)
    todoApi(method, body)     server 的 /api/todos (GET / POST)；待辦只由 server 讀寫
    mailItem(id)              data/mail/state.json 裡那封信的分級結果 (唯讀)
    muteSender(addr)          寫進 data/mail/rules.json 的 mute
    mailDone(id)              標已處理 (server /api/mail；面板主頁就不再列)
  }
*/
const TD = require("./todos");

function keyboard(rows) {
  return { inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) };
}

function createBot(deps, pluginFactories = []) {
  const say = (text, extra = {}) => deps.tg("sendMessage", { chat_id: deps.chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
  const edit = (msg, text, markup) => deps.tg("editMessageText", { chat_id: deps.chatId, message_id: msg.message_id, text, parse_mode: "HTML",
    ...(markup ? { reply_markup: markup } : {}) });
  const plugins = pluginFactories.map((f) => f({ say, edit, keyboard }));

  const escHtml = (x) => String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function todoList(r) {
    const open = TD.openSorted(r);
    if (!open.length) return { text: "✅ 沒有待辦。/todo 明天 內容 可以新增（生活 / 工作的：/todo 生活 內容、/todo 工作 內容）" };
    // 依分類分組 (投資 → 生活 → 工作)，編號跨組連續，最多列 15 項
    const shown = [];
    const lines = [];
    for (const g of TD.groups(r)) {
      const take = g.items.slice(0, 15 - shown.length);
      if (!take.length) break;
      lines.push("", `<b>${g.name}</b>`);
      for (const x of take) { shown.push(x); lines.push(`${shown.length}. ${escHtml(TD.itemLine(x, r.today))}`); }
    }
    if (open.length > shown.length) lines.push(`…還有 ${open.length - shown.length} 項，看面板`);
    return {
      text: [`<b>📌 待辦（${open.length}）</b>`, ...lines, "", "按 ✅ 完成、▶ 開始進行 (⏸ 改回)、⏰ 延後一天 · 🔵 = 進行中"].join("\n"),
      markup: keyboard(shown.map((x, i) => [[`✅ ${i + 1}`, `td:${x.id}`],
        [TD.progressOf(x) === "doing" ? `⏸ ${i + 1}` : `▶ ${i + 1}`, `tp:${x.id}`], [`⏰ ${i + 1}`, `tz:${x.id}`]])),
    };
  }
  async function todoCommand(arg) {
    try {
      if (!arg) {
        const l = todoList(await deps.todoApi("GET"));
        return say(l.text, l.markup ? { reply_markup: l.markup } : {});
      }
      const r = await deps.todoApi("POST", { action: "add", text: arg });
      if (r.status !== "ok") throw new Error(r.error || "新增失敗");
      return say(`📌 已加入：${escHtml(TD.itemLine(r.added, r.today))}\n/todos 看全部`);
    } catch (e) {
      return say(`⚠️ 待辦：${escHtml(e.message)}`);
    }
  }
  async function todoTap(action, id, msg) {
    try {
      let body = action === "done" ? { action, id } : { action, id, days: 1 };
      if (action === "progress") { // 切換：看現在的狀態
        const cur = ((await deps.todoApi("GET")).items || []).find((x) => x.id === id);
        body = { action, id, progress: cur && TD.progressOf(cur) === "doing" ? "todo" : "doing" };
      }
      const r = await deps.todoApi("POST", body);
      if (r.status !== "ok") throw new Error(r.error || "失敗");
      const l = todoList(r);
      return edit(msg, l.text, l.markup);
    } catch (e) {
      return say(`⚠️ 待辦：${escHtml(e.message)}`);
    }
  }

  // ── 重要郵件的按鈕 ──
  async function mailTap(action, id, msg) {
    const it = deps.mailItem(id);
    if (!it) return say("找不到這封信（可能超過 14 天已清掉），請到 Gmail 處理。");
    const base = require("./mail").alertText(it);
    if (action === "todo") {
      try {
        const title = `${it.action || it.summary}（${it.from || it.fromAddr}）`;
        const r = await deps.todoApi("POST", { action: "add", text: `生活 ${it.due ? it.due + " " : ""}${title}` });
        if (r.status !== "ok") throw new Error(r.error || "新增失敗");
        await deps.mailDone(id).catch(() => {}); // 已經變成待辦了，郵件這邊不用再提醒
        return edit(msg, `${base}\n\n📌 已加到待辦：${escHtml(TD.itemLine(r.added, r.today))}`);
      } catch (e) {
        return say(`⚠️ 待辦：${escHtml(e.message)}`);
      }
    }
    if (action === "done") {
      try { await deps.mailDone(id); } catch (e) { return say(`⚠️ 郵件：${escHtml(e.message)}`); }
      return edit(msg, `${base}\n\n✅ 已處理`);
    }
    const addr = String(it.fromAddr || "").toLowerCase();
    deps.muteSender(addr);
    return edit(msg, `${base}\n\n🔕 之後 ${escHtml(addr)} 的信不會再通知（除非你寄過信給對方）`);
  }


  async function command(text) {
    const cmd = text.trim().split(/\s+/)[0].replace(/@.*$/, "");
    if (cmd === "/todo" || cmd === "/todos") return todoCommand(text.trim().replace(/^\S+\s*/, ""));
    const p = plugins.find((x) => x.commands?.has(cmd));
    if (p) return p.command(text, cmd);
    if (cmd === "/status" || cmd === "/start" || cmd === "/help") {
      return say([...plugins.flatMap((x) => x.status?.() || []), ...plugins.flatMap((x) => x.help || []),
        "/todo 明天 內容 新增待辦 (生活 / 工作的：/todo 生活 週五 內容、/todo 工作 內容) · /todos 列出待辦"].join("\n"));
    }
  }

  const CALLBACKS = {
    td: (id, msg) => todoTap("done", id, msg),
    tz: (id, msg) => todoTap("snooze", id, msg),
    tp: (id, msg) => todoTap("progress", id, msg),
    mt: (id, msg) => mailTap("todo", id, msg),
    mm: (id, msg) => mailTap("mute", id, msg),
    md: (id, msg) => mailTap("done", id, msg),
  };

  async function handleUpdate(u) {
    const chatOf = (m) => String(m?.chat?.id ?? "");
    if (u.callback_query) {
      const q = u.callback_query;
      if (chatOf(q.message) !== String(deps.chatId) || String(q.from?.id) !== String(deps.chatId)) return; // 不是本人：不理
      await deps.tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      const [k, id] = String(q.data || "").split(":");
      const fn = CALLBACKS[k] || plugins.map((x) => x.callbacks?.[k]).find(Boolean);
      return fn ? fn(id, q.message) : undefined;
    }
    const m = u.message;
    if (!m || chatOf(m) !== String(deps.chatId) || String(m.from?.id) !== String(deps.chatId)) return;
    if (typeof m.text === "string" && m.text.startsWith("/")) return command(m.text);
  }

  return { handleUpdate, plugins };
}

module.exports = { createBot, keyboard };
