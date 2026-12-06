/*
  自己加的名言佳句 (data/quotes.json，只由 server /api/quotes 寫)。內建的在 public/quotes.js。
  { items: [{ id, zh | en, by, createdAt }], hidden: [內建名言的 key (中文原文，沒有就英文)] } — 有中文字的存 zh，全英文的存 en (英文介面照原文顯示)
*/
const items = (st) => (st && Array.isArray(st.items) ? st.items : []);
const CJK = /[一-鿿]/;

function add(st, { text, by }, { now, newId }) {
  const t = String(text || "").trim().slice(0, 500);
  if (!t) throw new Error("名言沒有內容");
  const src = String(by || "").trim().slice(0, 100);
  const q = { id: newId(), ...(CJK.test(t) ? { zh: t } : { en: t }), by: src, createdAt: now };
  return { ...st, items: [...items(st), q] };
}

function remove(st, id) {
  if (!items(st).some((x) => x.id === id)) throw new Error("找不到這句");
  return { ...st, items: items(st).filter((x) => x.id !== id) };
}

// 內建的不能改檔，刪除 = 記在 hidden 裡不顯示
const hidden = (st) => (st && Array.isArray(st.hidden) ? st.hidden : []);
function hide(st, key) {
  const k = String(key || "").trim();
  if (!k) throw new Error("要刪哪一句？");
  return hidden(st).includes(k) ? st : { ...st, hidden: [...hidden(st), k] };
}
const restoreAll = (st) => ({ ...st, hidden: [] });

module.exports = { add, remove, items, hide, hidden, restoreAll };
