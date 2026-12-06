/*
  🇯🇵 永住申請檢查表的狀態 (data/residency.json，只由 server /api/residency 寫)。文件清單在 public/residency.js。
  { track: "std" | "hsp70" | "hsp80", items: { [文件 id]: { done, date: "YYYY-MM-DD" | "", note } } }
*/
const { TRACKS } = require("../public/residency.js");

function setTrack(st, track) {
  if (!TRACKS[track]) throw new Error(`申請類別只能是 ${Object.keys(TRACKS).join(" / ")}`);
  return { ...st, track };
}

// 只改有傳的欄位 (done / date / note)
function update(st, { id, done, date, note }, docs) {
  if (!docs.some((d) => d.id === id)) throw new Error(`找不到文件 ${id}`);
  const items = { ...(st && st.items) };
  const cur = { done: false, date: "", note: "", ...items[id] };
  if (done !== undefined) cur.done = !!done;
  if (date !== undefined) {
    const d = String(date || "");
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error("日期格式要是 YYYY-MM-DD");
    cur.date = d;
  }
  if (note !== undefined) cur.note = String(note || "").trim().slice(0, 500);
  items[id] = cur;
  return { ...st, items };
}

module.exports = { setTrack, update };
