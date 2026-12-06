/*
  Google Calendar「iCal 格式的私密網址」解析 — 純函式，不靠套件 (server.js 只用 Node 內建)
  ===============================================================================
  Google 日曆 → 設定 → 你的日曆 → 整合日曆 → iCal 格式的私密網址。唯讀、不會過期、不用 OAuth。
  網址等同密碼 (拿到就看得到行程)，放在鑰匙圈 stock-dashboard / GCAL_ICS_PERSONAL、GCAL_ICS_WORK。

  支援：UTC / TZID / 浮動時間 / 全天、換行續接與跳脫字元、STATUS:CANCELLED、EXDATE、
        RECURRENCE-ID (改過時間的那一次)、RRULE 的 DAILY / WEEKLY(BYDAY) / MONTHLY(BYMONTHDAY、2TU、-1FR)
        / YEARLY，加 INTERVAL、COUNT、UNTIL。看不懂的 RRULE 只保留第一次。
  時區換算用 Intl (Node 內建 ICU)，夏令時間也對。
*/

const DAY = 86400000;
const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// ── 時區 ──
const fmtCache = {};
function fmt(tz) {
  return (fmtCache[tz] ||= new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }));
}
function partsIn(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
const validTz = (tz) => { try { fmt(tz); return true; } catch { return false; } };
// 某時區的牆上時間 → UTC ms
function wallToUtc(w, tz) {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  if (!tz || tz === "UTC") return guess;
  const off = (ms) => { const p = partsIn(ms, tz); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - ms; };
  const o1 = off(guess);
  const t = guess - o1;
  const o2 = off(t);
  return o2 === o1 ? t : guess - o2;
}
const isoDate = (ms, tz = "UTC") => { const p = partsIn(ms, tz); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };

// ── 解析 ──
function unfold(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}
const unescape = (v) => v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

function parseLine(line) {
  const i = line.indexOf(":");
  if (i < 0) return null;
  const [name, ...ps] = line.slice(0, i).split(";");
  const params = {};
  for (const p of ps) { const [k, v] = p.split("="); params[k.toUpperCase()] = (v || "").replace(/^"|"$/g, ""); }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

// "20261125T100000Z" / "20261125" → { wall, date, utc, tz }
function parseDt(prop, defTz) {
  const m = String(prop.value).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const date = !m[4];
  const tz = prop.params.TZID && validTz(prop.params.TZID) ? prop.params.TZID : defTz;
  return { wall: { y: +m[1], m: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) }, date, utc: !!m[7], tz };
}

function readEvents(text, defTz) {
  const out = [];
  let cur = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") { cur = { exdates: [] }; continue; }
    if (line === "END:VEVENT") { if (cur?.start) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === "UID") cur.uid = p.value;
    else if (p.name === "SUMMARY") cur.title = unescape(p.value);
    else if (p.name === "LOCATION") cur.location = unescape(p.value);
    else if (p.name === "STATUS") cur.status = p.value.toUpperCase();
    else if (p.name === "DTSTART") cur.start = parseDt(p, defTz);
    else if (p.name === "DTEND") cur.end = parseDt(p, defTz);
    else if (p.name === "DURATION") cur.duration = p.value;
    else if (p.name === "RRULE") cur.rrule = Object.fromEntries(p.value.split(";").map((kv) => kv.split("=")));
    else if (p.name === "RECURRENCE-ID") cur.recurrenceId = parseDt(p, defTz);
    else if (p.name === "EXDATE") {
      for (const v of p.value.split(",")) { const d = parseDt({ ...p, value: v }, defTz); if (d) cur.exdates.push(d); }
    }
  }
  return out;
}

// 牆上時間 (當 UTC 算) 的加減
const wallMs = (w) => Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
const toWall = (ms) => { const d = new Date(ms); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }; };
// dt (含 date / utc / tz) → 實際 UTC ms；全天 = 該天 0 點 (dayTz)
function instant(dt, dayTz) {
  if (dt.date) return wallToUtc({ ...dt.wall, h: 0, mi: 0, s: 0 }, dayTz);
  if (dt.utc) return wallMs(dt.wall);
  return wallToUtc(dt.wall, dt.tz);
}

function durationMs(s) {
  const m = String(s || "").match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  return (((+m[1] || 0) * 7 + (+m[2] || 0)) * 24 * 3600 + (+m[3] || 0) * 3600 + (+m[4] || 0) * 60 + (+m[5] || 0)) * 1000;
}

// 重複規則 → 依序產生每一次的牆上時間 (ms)；看不懂回 null
function* occurrences(start, rule) {
  const freq = rule.FREQ;
  const interval = Math.max(1, +rule.INTERVAL || 1);
  const s0 = wallMs(start.wall);
  const tod = s0 % DAY;
  const sd = new Date(s0);
  if (freq === "DAILY") {
    for (let k = 0; ; k++) yield s0 + k * interval * DAY;
  }
  if (freq === "WEEKLY") {
    const days = (rule.BYDAY ? rule.BYDAY.split(",") : [Object.keys(WD)[sd.getUTCDay()]]).map((x) => WD[x.slice(-2)])
      .filter((x) => x != null).map((x) => (x + 6) % 7).sort((a, b) => a - b); // 週一 = 0
    const weekStart = s0 - tod - ((sd.getUTCDay() + 6) % 7) * DAY;
    for (let k = 0; ; k++) {
      for (const off of days) {
        const t = weekStart + k * interval * 7 * DAY + off * DAY + tod;
        if (t >= s0) yield t;
      }
    }
  }
  if (freq === "MONTHLY" || freq === "YEARLY") {
    const step = freq === "YEARLY" ? 12 * interval : interval;
    for (let k = 0; ; k++) {
      const mIdx = sd.getUTCMonth() + k * step;
      const y = sd.getUTCFullYear() + Math.floor(mIdx / 12), mo = ((mIdx % 12) + 12) % 12;
      const dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      let dayList = [];
      if (freq === "MONTHLY" && rule.BYDAY) {
        for (const b of rule.BYDAY.split(",")) {
          const mm = b.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
          if (!mm || !mm[1]) continue;
          const n = +mm[1], wd = WD[mm[2]];
          if (n > 0) {
            const first = (wd - new Date(Date.UTC(y, mo, 1)).getUTCDay() + 7) % 7 + 1;
            dayList.push(first + (n - 1) * 7);
          } else {
            const last = dim - ((new Date(Date.UTC(y, mo, dim)).getUTCDay() - wd + 7) % 7);
            dayList.push(last + (n + 1) * 7);
          }
        }
      } else if (freq === "MONTHLY" && rule.BYMONTHDAY) {
        dayList = rule.BYMONTHDAY.split(",").map(Number).map((d) => (d < 0 ? dim + d + 1 : d));
      } else {
        dayList = [sd.getUTCDate()];
      }
      for (const d of dayList.filter((d) => d >= 1 && d <= dim).sort((a, b) => a - b)) {
        const t = Date.UTC(y, mo, d) + tod;
        if (t >= s0) yield t;
      }
    }
  }
  return null;
}

// 視窗 [from, to) 內的行程；opts.tz = 全天 / 浮動時間用的時區 (預設 UTC)，opts.cal = 日曆名稱
function eventsBetween(text, from, to, { tz = "UTC", cal = "" } = {}) {
  const evs = readEvents(text, tz);
  const overridden = new Set(evs.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${instant(e.recurrenceId, tz)}`));
  const out = [];
  const push = (e, startMs, len) => {
    const end = startMs + len;
    if (!(end > from && startMs < to) && !(len === 0 && startMs >= from && startMs < to)) return;
    const allDay = e.start.date;
    out.push({
      uid: e.uid, title: e.title || "(沒有標題)", location: e.location || "", start: startMs, end, allDay, cal,
      ...(allDay ? { startDate: isoDate(startMs, tz), endDate: isoDate(end, tz) } : {}),
    });
  };
  for (const e of evs) {
    if (e.status === "CANCELLED") continue;
    const s = instant(e.start, tz);
    let len = e.end ? instant(e.end, tz) - s : durationMs(e.duration);
    if (len == null || len < 0) len = e.start.date ? DAY : 0;
    if (!e.rrule || e.recurrenceId) { push(e, s, len); continue; }

    const gen = occurrences(e.start, e.rrule);
    const first = gen.next();
    if (first.done) { push(e, s, len); continue; } // 看不懂的規則：只保留第一次
    const ex = new Set(e.exdates.map((d) => instant(d, tz)));
    const count = +e.rrule.COUNT || Infinity;
    const until = e.rrule.UNTIL ? parseDt({ value: e.rrule.UNTIL, params: {} }, tz) : null;
    const untilMs = until ? (until.date ? instant(until, tz) + DAY - 1 : until.utc ? wallMs(until.wall) : instant(until, tz)) : Infinity;
    let n = 0;
    for (let r = first, guard = 0; !r.done && guard < 20000; r = gen.next(), guard++) {
      const w = toWall(r.value);
      const t = instant({ ...e.start, wall: w }, tz);
      if (t > untilMs || t >= to || ++n > count) break;
      if (ex.has(t) || overridden.has(`${e.uid}|${t}`)) continue;
      push(e, t, len);
    }
  }
  return out.sort((a, b) => a.start - b.start || (b.allDay - a.allDay));
}

// ── 排版 ──
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const hhmm = (ms, tz) => { const p = partsIn(ms, tz); return `${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`; };
const dayKey = (e, tz) => (e.allDay ? e.startDate : isoDate(e.start, tz));

function eventLine(e, tz) {
  const when = e.allDay ? "全天" : hhmm(e.start, tz);
  return `${when}　${e.title}${e.location ? `（${e.location}）` : ""}${e.cal ? ` · ${e.cal}` : ""}`;
}

// 早報用：今天的行程 (呼叫端先篩好今天的)
function agendaText(events, { tz }) {
  if (!events.length) return "";
  const sorted = [...events].sort((a, b) => (b.allDay - a.allDay) || a.start - b.start);
  return [`<b>📅 今天行程（${events.length}）</b>`, ...sorted.map((e) => `• ${esc(eventLine(e, tz))}`)].join("\n");
}

module.exports = { eventsBetween, agendaText, eventLine, dayKey, isoDate, hhmm };
