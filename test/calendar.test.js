/*
  lib/calendar.js — Google Calendar「iCal 私密網址」解析 + 重複行程展開 (不靠套件)
*/
const test = require("node:test");
const assert = require("node:assert");
const C = require("../lib/calendar");

const ics = (...events) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const iso = (ms) => new Date(ms).toISOString();
const between = (text, from, to) => C.eventsBetween(text, Date.parse(from), Date.parse(to), { cal: "個人" });

test("單次行程：UTC、TZID (台北 / 東京)、全天、換行續接與跳脫字元", () => {
  const text = ics(
    ["UID:a", "DTSTART:20261125T010000Z", "DTEND:20261125T020000Z", "SUMMARY:UTC 會議"],
    ["UID:b", "DTSTART;TZID=Asia/Taipei:20261125T140000", "DTEND;TZID=Asia/Taipei:20261125T150000", "SUMMARY:台北 14:00",
      "LOCATION:信義區\\, 台北"],
    ["UID:c", "DTSTART;TZID=Asia/Tokyo:20261126T093000", "DTEND;TZID=Asia/Tokyo:20261126T100000", "SUMMARY:很長的標題",
      " 接在下一行\\n第二行"],
    ["UID:d", "DTSTART;VALUE=DATE:20261127", "DTEND;VALUE=DATE:20261129", "SUMMARY:連假"],
  );
  const ev = between(text, "2026-11-24T00:00:00Z", "2026-12-01T00:00:00Z");
  assert.deepStrictEqual(ev.map((e) => [e.title, iso(e.start), e.allDay]), [
    ["UTC 會議", "2026-11-25T01:00:00.000Z", false],
    ["台北 14:00", "2026-11-25T06:00:00.000Z", false],
    ["很長的標題接在下一行 第二行", "2026-11-26T00:30:00.000Z", false],
    ["連假", "2026-11-27T00:00:00.000Z", true],
  ]);
  assert.strictEqual(ev[1].location, "信義區, 台北");
  assert.strictEqual(ev[1].cal, "個人");
  assert.deepStrictEqual([ev[3].startDate, ev[3].endDate], ["2026-11-27", "2026-11-29"]); // 全天：end 不含
});

test("視窗過濾：結束在視窗前、開始在視窗後的不算；橫跨視窗的算；取消的不算", () => {
  const text = ics(
    ["UID:a", "DTSTART:20261120T010000Z", "DTEND:20261120T020000Z", "SUMMARY:太早"],
    ["UID:b", "DTSTART:20261210T010000Z", "DTEND:20261210T020000Z", "SUMMARY:太晚"],
    ["UID:c", "DTSTART;VALUE=DATE:20261123", "DTEND;VALUE=DATE:20261126", "SUMMARY:橫跨"],
    ["UID:d", "DTSTART:20261125T010000Z", "DTEND:20261125T020000Z", "SUMMARY:取消了", "STATUS:CANCELLED"],
  );
  assert.deepStrictEqual(between(text, "2026-11-24T15:00:00Z", "2026-12-01T00:00:00Z").map((e) => e.title), ["橫跨"]);
});

test("每週重複：BYDAY、EXDATE 跳過、RECURRENCE-ID 改時間的那次用新的", () => {
  const text = ics(
    ["UID:w", "DTSTART;TZID=Asia/Tokyo:20261102T100000", "DTEND;TZID=Asia/Tokyo:20261102T110000", "SUMMARY:週會",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TH", "EXDATE;TZID=Asia/Tokyo:20261126T100000"],
    ["UID:w", "RECURRENCE-ID;TZID=Asia/Tokyo:20261130T100000", "DTSTART;TZID=Asia/Tokyo:20261130T150000",
      "DTEND;TZID=Asia/Tokyo:20261130T160000", "SUMMARY:週會 (改下午)"],
  );
  const ev = between(text, "2026-11-22T15:00:00Z", "2026-12-04T15:00:00Z"); // 東京 11/23 – 12/4
  assert.deepStrictEqual(ev.map((e) => [e.title, iso(e.start)]), [
    ["週會", "2026-11-23T01:00:00.000Z"], // 一
    // 11/26 (四) 被 EXDATE 跳過
    ["週會 (改下午)", "2026-11-30T06:00:00.000Z"], // 一，改到 15:00
    ["週會", "2026-12-03T01:00:00.000Z"], // 四
  ]);
});

test("重複：INTERVAL、COUNT、UNTIL、DAILY", () => {
  const text = ics(
    ["UID:a", "DTSTART:20261101T000000Z", "DTEND:20261101T003000Z", "SUMMARY:隔週", "RRULE:FREQ=WEEKLY;INTERVAL=2"],
    ["UID:b", "DTSTART:20261123T000000Z", "DTEND:20261123T003000Z", "SUMMARY:三次", "RRULE:FREQ=DAILY;COUNT=3"],
    ["UID:c", "DTSTART:20261120T000000Z", "DTEND:20261120T003000Z", "SUMMARY:到 25 號", "RRULE:FREQ=DAILY;UNTIL=20261125T000000Z"],
  );
  const ev = between(text, "2026-11-24T00:00:00Z", "2026-12-02T00:00:00Z");
  const by = (t) => ev.filter((e) => e.title === t).map((e) => iso(e.start).slice(0, 10));
  assert.deepStrictEqual(by("隔週"), ["2026-11-29"]);
  assert.deepStrictEqual(by("三次"), ["2026-11-24", "2026-11-25"]); // 11/23 在視窗前，第 3 次是 11/25
  assert.deepStrictEqual(by("到 25 號"), ["2026-11-24", "2026-11-25"]);
});

test("每月：第幾個星期幾 (2TU、-1FR)、固定日期；每年 (生日)", () => {
  const text = ics(
    ["UID:a", "DTSTART:20260908T010000Z", "DTEND:20260908T020000Z", "SUMMARY:第二個週二", "RRULE:FREQ=MONTHLY;BYDAY=2TU"],
    ["UID:b", "DTSTART:20260925T010000Z", "DTEND:20260925T020000Z", "SUMMARY:最後週五", "RRULE:FREQ=MONTHLY;BYDAY=-1FR"],
    ["UID:c", "DTSTART;VALUE=DATE:20260115", "SUMMARY:15 號", "RRULE:FREQ=MONTHLY"],
    ["UID:d", "DTSTART;VALUE=DATE:19801203", "SUMMARY:生日", "RRULE:FREQ=YEARLY"],
  );
  const ev = between(text, "2026-11-30T15:00:00Z", "2026-12-31T15:00:00Z");
  assert.deepStrictEqual(ev.map((e) => [e.title, e.allDay ? e.startDate : iso(e.start).slice(0, 10)]), [
    ["生日", "2026-12-03"],
    ["第二個週二", "2026-12-08"],
    ["15 號", "2026-12-15"],
    ["最後週五", "2026-12-25"],
  ]);
});

test("看不懂的重複規則 → 至少保留第一次，不會整個檔案失敗", () => {
  const text = ics(["UID:a", "DTSTART:20261125T010000Z", "DTEND:20261125T020000Z", "SUMMARY:怪", "RRULE:FREQ=SECONDLY"]);
  assert.deepStrictEqual(between(text, "2026-11-24T00:00:00Z", "2026-12-01T00:00:00Z").map((e) => e.title), ["怪"]);
});

// ── 排版 ──
const TZ = "Asia/Tokyo";
const T = (s) => Date.parse(s);

test("agendaText：今天的行程依時間排、全天在前、標出哪個日曆 (Telegram HTML，跳脫)", () => {
  const evs = [
    { title: "週會 <A>", start: T("2026-11-25T01:00:00Z"), end: T("2026-11-25T02:00:00Z"), allDay: false, cal: "公司" },
    { title: "連假", startDate: "2026-11-25", endDate: "2026-11-26", start: T("2026-11-24T15:00:00Z"), allDay: true, cal: "個人" },
    { title: "牙醫", start: T("2026-11-25T09:30:00Z"), end: T("2026-11-25T10:00:00Z"), allDay: false, cal: "個人", location: "澀谷" },
  ];
  assert.strictEqual(C.agendaText(evs, { tz: TZ }), [
    "<b>📅 今天行程（3）</b>",
    "• 全天　連假 · 個人",
    "• 10:00　週會 &lt;A&gt; · 公司",
    "• 18:30　牙醫（澀谷） · 個人",
  ].join("\n"));
  assert.strictEqual(C.agendaText([], { tz: TZ }), "");
});

test("dayKey：依本地時區算日期；全天用 startDate", () => {
  assert.strictEqual(C.dayKey({ start: T("2026-11-25T16:00:00Z"), allDay: false }, TZ), "2026-11-26");
  assert.strictEqual(C.dayKey({ startDate: "2026-11-27", allDay: true }, TZ), "2026-11-27");
});
