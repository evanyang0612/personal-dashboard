/*
  待辦 — 純函式 (Telegram /todo、面板待辦卡、自動待辦、早報提醒)
  ================================================================
  資料在 data/todos.json (不進版控)，只由 server.js 的 /api/todos 讀寫；機器人也走這支 API，
  避免兩個程序同時改檔互相蓋掉。

  state = { items: [{ id, title, due: "YYYY-MM-DD"|null, status: "open"|"done",
                      source: "user"|"auto", key?, createdAt, doneAt?, doneBy? }] }

  自動待辦 (source "auto")：autoItems() 依 Schwab 授權 (+ 私人模組的交易建議 / 計分卡) 算出「現在該做的事」，
  syncAuto() 用 key 對齊：新的建立、條件消失的自動完成 (doneBy "auto")。
  你手動完成的不會再冒出來；同一件事換了新的 key (例如批次重新成立、成立日不同) 才是新待辦。
*/

const DAY = 86400000;
const addDays = (iso, k) => new Date(Date.parse(iso + "T00:00:00Z") + k * DAY).toISOString().slice(0, 10);
const md = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const items = (st) => (Array.isArray(st?.items) ? st.items : []);

function validIso(y, m, d) {
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(iso + "T00:00:00Z");
  return !isNaN(t) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

const WEEKDAY = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

// 開頭的日期字 → 截止日；其餘當標題
function dateToken(tok, today) {
  if (tok === "今天") return today;
  if (tok === "明天") return addDays(today, 1);
  if (tok === "後天") return addDays(today, 2);
  let m = tok.match(/^(?:週|周|星期|禮拜)([日天一二三四五六])$/);
  if (m) {
    const cur = new Date(today + "T00:00:00Z").getUTCDay();
    const diff = ((WEEKDAY[m[1]] - cur + 7) % 7) || 7;
    return addDays(today, diff);
  }
  m = tok.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return validIso(+m[1], +m[2], +m[3]);
  m = tok.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    const y = +today.slice(0, 4);
    const iso = validIso(y, +m[1], +m[2]);
    if (!iso) return null;
    return iso < today ? validIso(y + 1, +m[1], +m[2]) : iso;
  }
  return null;
}

// 分類：開頭寫「生活」「工作」或「投資」；沒寫 = 投資 (自動待辦都是投資)
const LISTS = { 投資: "invest", 生活: "life", 工作: "work" };
const LIST_NAME = { invest: "📈 投資", life: "🏠 生活", work: "💻 工作" };
const LIST_KEYS = Object.keys(LIST_NAME);
const LIST_ICON = { life: "🏠 ", work: "💻 " };
const listOf = (x) => x.list || "invest";

// defaultList = 面板選的分類；開頭有寫分類的以寫的為準
function parseTodo(text, today, defaultList = "invest") {
  let s = String(text || "").trim();
  let list = LIST_KEYS.includes(defaultList) ? defaultList : "invest";
  const lm = s.match(/^(投資|生活|工作)(?:\s+|$)/);
  if (lm) { list = LISTS[lm[1]]; s = s.slice(lm[0].length); }
  const [first, ...rest] = s.split(/\s+/);
  const due = first ? dateToken(first, today) : null;
  const title = (due ? rest.join(" ") : s).trim();
  if (!title) throw new Error("待辦沒有內容");
  return { title, due, list };
}

function add(st, { title, due = null, list = "invest" }, { now, newId }) {
  const t = String(title || "").trim().slice(0, 200);
  if (!t) throw new Error("待辦沒有內容");
  return { ...st, items: [...items(st), { id: newId(), title: t, due, list: LIST_KEYS.includes(list) ? list : "invest", status: "open", source: "user", createdAt: now }] };
}

function update(st, id, fn) {
  const list = items(st);
  if (!list.some((x) => x.id === id)) throw new Error("找不到這個待辦");
  return { ...st, items: list.map((x) => (x.id === id ? fn(x) : x)) };
}

// 改內容 / 日期 (YYYY-MM-DD 或 null) / 分類 (invest | life | work)；沒給的欄位不動。自動建立的不能改 (同步會蓋掉)
function edit(st, id, { title, due, list } = {}) {
  const cur = items(st).find((x) => x.id === id);
  if (!cur) throw new Error("找不到這個待辦");
  if (cur.source === "auto") throw new Error("自動建立的待辦不能改 (條件消失會自己打勾)");
  const patch = {};
  if (title !== undefined) {
    const t = String(title || "").trim().slice(0, 200);
    if (!t) throw new Error("待辦沒有內容");
    patch.title = t;
  }
  if (due !== undefined) {
    if (due === null || due === "") patch.due = null;
    else {
      const m = String(due).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const ok = m && validIso(+m[1], +m[2], +m[3]);
      if (!ok) throw new Error("日期不對 (YYYY-MM-DD)");
      patch.due = ok;
    }
  }
  if (list !== undefined) {
    if (!LIST_KEYS.includes(list)) throw new Error(`分類只能是 ${LIST_KEYS.join(" / ")}`);
    patch.list = list;
  }
  return update(st, id, (x) => {
    const out = { ...x, ...patch };
    if (patch.due !== undefined && patch.due !== x.due) delete out.reminded; // 期限改了 → 提醒重新算
    return out;
  });
}

// 進度：尚未進行 (todo，沒設也算) / 進行中 (doing)。完成照舊用 status = done
const PROGRESS = new Set(["todo", "doing"]);
const progressOf = (x) => (x.progress === "doing" ? "doing" : "todo");
function setProgress(st, id, progress) {
  if (!PROGRESS.has(progress)) throw new Error("狀態只能是 todo (尚未進行) / doing (進行中)");
  const cur = items(st).find((x) => x.id === id);
  if (cur && cur.status === "done") throw new Error("已完成的待辦不用設進度");
  return update(st, id, (x) => ({ ...x, progress }));
}

const complete = (st, id, now) => update(st, id, (x) => ({ ...x, status: "done", doneAt: now, doneBy: "user" }));
const reopen = (st, id) => update(st, id, (x) => {
  const { doneAt, doneBy, ...rest } = x;
  return { ...rest, status: "open" };
});
// 從原本的截止日往後；沒有截止日或已經逾期 → 從今天往後
const snooze = (st, id, today, days = 1) => update(st, id, (x) => ({
  ...x, due: addDays(x.due && x.due >= today ? x.due : today, days),
}));

function openSorted(st) {
  return items(st).filter((x) => x.status === "open").sort((a, b) => {
    if (progressOf(a) !== progressOf(b)) return progressOf(a) === "doing" ? -1 : 1; // 進行中的排前面
    if (!a.due !== !b.due) return a.due ? -1 : 1;
    if (a.due !== b.due) return a.due < b.due ? -1 : 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

// 依分類分開 (投資 → 生活 → 工作)，各自照 openSorted 的順序；空的分類不列
function groups(st) {
  const open = openSorted(st);
  return LIST_KEYS.map((list) => ({ list, name: LIST_NAME[list], items: open.filter((x) => listOf(x) === list) }))
    .filter((g) => g.items.length);
}

function buckets(st, today) {
  const open = openSorted(st);
  return {
    overdue: open.filter((x) => x.due && x.due < today),
    today: open.filter((x) => x.due === today),
    later: open.filter((x) => !x.due || x.due > today),
  };
}

function syncAuto(st, auto, { now, newId }) {
  const want = new Map(auto.map((a) => [a.key, a]));
  const list = items(st).map((x) => {
    if (x.source !== "auto") return x;
    const a = want.get(x.key);
    if (a) return x.status === "open" ? { ...x, title: a.title, due: a.due } : x;
    return x.status === "open" ? { ...x, status: "done", doneAt: now, doneBy: "auto" } : x;
  });
  const have = new Set(list.filter((x) => x.source === "auto").map((x) => x.key));
  for (const a of auto) {
    if (!have.has(a.key)) list.push({ id: newId(), key: a.key, title: a.title, due: a.due, list: "invest", status: "open", source: "auto", createdAt: now });
  }
  return { ...st, items: list };
}

const prune = (st, now, keepDays = 30) => ({
  ...st, items: items(st).filter((x) => x.status === "open" || !x.doneAt || now - x.doneAt <= keepDays * DAY),
});

// ── 自動待辦來源 ──
// schwab = checkSchwabToken()。交易相關的 (成立沒買的批次、長線計分卡) 在私人模組 private/lib/trade-todos.js
function autoItems({ schwab, today }) {
  const out = [];
  if (schwab && (schwab.status === "expiring" || schwab.status === "expired")) {
    const d = Math.max(0, Math.floor(schwab.daysLeft ?? 0));
    out.push({
      key: "schwab-token",
      title: schwab.status === "expired" ? "Schwab 授權已過期：重新授權" : `Schwab 授權約 ${d} 天後到期：重新授權`,
      due: schwab.status === "expired" ? today : addDays(today, d),
    });
  }
  return out;
}

// ── 截止日提醒：一週前、三天前、當天各推一次 Telegram (server 每 30 分鐘檢查) ──
const REMIND_AT = [7, 3, 0];
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
// 回傳該發的 [{ id, offset, daysLeft, item }]；一個待辦一次只發最近的那個點 (剛設 2 天後到期 → 只發「三天前」)
function dueReminders(st, today) {
  const out = [];
  for (const x of items(st)) {
    if (x.status !== "open" || !x.due) continue;
    const left = daysBetween(today, x.due);
    if (left < 0) continue;
    const offset = REMIND_AT.filter((k) => left <= k).pop();
    if (offset == null || (x.reminded || []).includes(offset)) continue;
    out.push({ id: x.id, offset, daysLeft: left, item: x });
  }
  return out;
}
// 記下發過的點 (含更早的點，不會再補發)
const markReminded = (st, id, offset) => update(st, id, (x) => ({
  ...x, reminded: [...new Set([...(x.reminded || []), ...REMIND_AT.filter((k) => k >= offset)])].sort((a, b) => b - a),
}));
function dueReminderText(x, daysLeft) {
  const head = daysLeft === 0 ? "⏰ 待辦今天到期" : `⏰ 待辦還有 ${daysLeft} 天到期（${md(x.due)}）`;
  return `<b>${head}</b>\n${LIST_ICON[listOf(x)] || ""}${esc(x.title)}`;
}

// ── 排版 ──
function itemLine(x, today) {
  let when = "";
  if (x.due) {
    if (x.due < today) when = `（逾期 ${md(x.due)}）`;
    else if (x.due === today) when = "（今天）";
    else if (x.due === addDays(today, 1)) when = "（明天）";
    else when = `（${md(x.due)}）`;
  }
  const pre = (progressOf(x) === "doing" ? "🔵 " : "") +
    (x.due && x.due < today ? "⚠️ " : x.source === "auto" ? "🤖 " : LIST_ICON[listOf(x)] || "");
  return `${pre}${x.title}${when}`;
}

// 早報最上面：只列逾期和今天到期 (Telegram HTML)
function reminderText(st, today) {
  const b = buckets(st, today);
  const list = [...b.overdue, ...b.today];
  if (!list.length) return "";
  return [`<b>📌 待辦（${list.length}）</b>`, ...list.map((x) => `• ${esc(itemLine(x, today))}`)].join("\n");
}

module.exports = {
  dueReminders, markReminded, dueReminderText, REMIND_AT,
  parseTodo, add, edit, setProgress, progressOf, groups, LIST_NAME, complete, reopen, snooze, openSorted, buckets, syncAuto, prune, autoItems, itemLine, reminderText, addDays,
};
