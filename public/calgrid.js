/*
  📅 行程頁的日曆排版 (像 Google 日曆的週檢視 / 月檢視)。純函式，日期都是 "YYYY-MM-DD" 字串。
  Loaded in the browser as window.CalGrid; required by test/calgrid.test.js.
*/
const DAY_MS = 86400000;
const MIN_H = 20; // 太短的行程至少畫 20 分鐘高，標題才看得到

const addDays = (iso, k) => new Date(Date.parse(iso + "T00:00:00Z") + k * DAY_MS).toISOString().slice(0, 10);
const weekday = (iso) => new Date(iso + "T00:00:00Z").getUTCDay(); // 0 = 週日
// 那一週的週日 (Google 日曆在台灣、日本預設週日開頭)
const weekStart = (iso) => addDays(iso, -weekday(iso));
const weekDays = (iso) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(iso), i));

// 月檢視：那個月 1 號所在週的週日開始，固定 6 週 42 格 (切換月份時高度不跳)
function monthGrid(iso) {
  const first = weekStart(iso.slice(0, 8) + "01");
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

// 這個行程有沒有出現在這一天：全天的看 startDate ~ endDate (不含 endDate)，有時間的看開始那天
function eventOnDay(e, iso) {
  if (e.allDay && e.startDate && e.endDate) return e.startDate <= iso && iso < e.endDate;
  return e.day === iso;
}

// 一天裡有時間的行程 → 位置 (top/height 用分鐘，0 = 當天 00:00) + 重疊時分欄 (col / cols)
function layoutDay(events, dayStartMs) {
  const items = events
    .filter((e) => !e.allDay)
    .map((e) => {
      const s = Math.max(0, Math.min(1440, (e.start - dayStartMs) / 60000));
      const end = Math.max(s, Math.min(1440, (e.end - dayStartMs) / 60000));
      const height = Math.min(Math.max(end - s, MIN_H), 1440 - s);
      return { e, top: s, height, col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.height - a.height);

  // 互相重疊 (連鎖也算) 的一群一起分欄
  let cluster = [], clusterEnd = -1;
  const flush = () => {
    const colEnds = [];
    for (const it of cluster) {
      let c = colEnds.findIndex((end) => end <= it.top);
      if (c === -1) { c = colEnds.length; colEnds.push(0); }
      colEnds[c] = it.top + it.height;
      it.col = c;
    }
    for (const it of cluster) it.cols = colEnds.length;
    cluster = [];
  };
  for (const it of items) {
    if (cluster.length && it.top >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.top + it.height);
  }
  if (cluster.length) flush();
  return items;
}

// 時間軸顯示幾點到幾點：預設 8–20，有更早或更晚的行程就撐開
function hourRange(events, dayStartMs, [lo, hi] = [8, 20]) {
  for (const e of events) {
    if (e.allDay) continue;
    const s = (e.start - dayStartMs) / 3600000, en = (e.end - dayStartMs) / 3600000;
    if (s >= 0 && s < 24) lo = Math.min(lo, Math.floor(s));
    if (en > 0) hi = Math.max(hi, Math.min(24, Math.ceil(en)));
  }
  return [lo, hi];
}

const CalGrid = { addDays, weekday, weekStart, weekDays, monthGrid, eventOnDay, layoutDay, hourRange };
if (typeof window !== "undefined") window.CalGrid = CalGrid;
if (typeof module !== "undefined") module.exports = CalGrid;
