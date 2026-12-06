/*
  lib/finra.js 的單元測試 — FINRA 美股融資 (Margin Statistics) 月資料
  年增率門檻 (1997–2026 檢查)：≥ +40% 集中在 2000 / 2007 / 2021 頭部；
  ≤ −30% 出現在 2001、2008–09、2022 去槓桿 (2001 還不是最低點)。
  年增率從 ≥40% 高點回落 20 個百分點以上 = 槓桿退潮 (2000、2007、2021 都出現過)。啟發式，非回測。
*/
const test = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const F = require("../lib/finra");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// 做一個最小的 zip (deflate) 給 readZipEntry 用
function makeZip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(text));
    const nb = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(Buffer.byteLength(text), 22);
    lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(Buffer.byteLength(text), 24);
    ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, data); centrals.push(ch, nb);
    off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

test("readZipEntry：從 xlsx (zip) 讀出指定檔案；沒有就回 null", () => {
  const z = makeZip({ "a.txt": "hello", "xl/sharedStrings.xml": "<sst>x</sst>" });
  assert.strictEqual(F.readZipEntry(z, "xl/sharedStrings.xml"), "<sst>x</sst>");
  assert.strictEqual(F.readZipEntry(z, "a.txt"), "hello");
  assert.strictEqual(F.readZipEntry(z, "nope"), null);
});

const SST = `<sst><si><t>Year-Month</t></si><si><t>Debit Balances in Customers' Securities Margin Accounts</t></si><si><t>Free Credit Balances in Customers' Cash Accounts</t></si><si><t>Free Credit Balances in Customers' Securities Margin Accounts</t></si><si><t>2026-10</t></si><si><t>2025-10</t></si></sst>`;
const SHEET = `<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>`
  + `<row r="2"><c r="A2" s="2" t="s"><v>4</v></c><c r="B2" s="3"><v>1448360</v></c><c r="C2" s="3"><v>210290</v></c><c r="D2" s="3"><v>212890</v></c></row>`
  + `<row r="3"><c r="A3" s="2" t="s"><v>5</v></c><c r="B3" s="3"><v>1000000</v></c><c r="C3"><v>1</v></c><c r="D3"><v>2</v></c></row></sheetData>`;

test("parseSheet：依表頭找欄位，回傳由舊到新的月資料 (百萬美元)", () => {
  assert.deepStrictEqual(F.parseSheet(SHEET, SST), [
    { month: "2025-10", debit: 1000000, freeCash: 1, freeMargin: 2 },
    { month: "2026-10", debit: 1448360, freeCash: 210290, freeMargin: 212890 },
  ]);
});

// 從 2024-01 開始的月序列，debit 由 f(i) 決定
const months = (n, f) => Array.from({ length: n }, (_, i) => {
  const y = 2024 + Math.floor(i / 12), m = (i % 12) + 1;
  return { month: `${y}-${String(m).padStart(2, "0")}`, debit: f(i), freeCash: 10, freeMargin: 20 };
});

test("finraGauge：年增率、12 個月內最高年增率、距融資高點、淨信用", () => {
  const s = months(25, (i) => (i === 24 ? 150 : i === 12 ? 100 : i === 18 ? 200 : 100));
  const g = F.finraGauge(s);
  assert.strictEqual(g.month, "2026-01");
  near(g.yoy, 0.5);
  near(g.peakYoy.yoy, 1.0); // 2025-07：200 / 100
  assert.strictEqual(g.peakYoy.month, "2025-07");
  near(g.fromPeak, 150 / 200 - 1);
  assert.strictEqual(g.netCredit, 30 - 150);
  assert.strictEqual(g.yoySeries.length, 13);
  assert.strictEqual(F.finraGauge(months(12, () => 1)), null);
});

const zoneOf = (vals) => F.finraGauge(months(12 + vals.length, (i) => (i < 12 ? 100 : 100 * (1 + vals[i - 12])))).zone;

test("zone：≥ +40% 過熱；從 ≥40% 高點回落 20 個百分點以上 = 退潮；≤ −30% 深度去槓桿；≤ −15% 去槓桿中；其他正常", () => {
  assert.strictEqual(zoneOf([0.45]), "hot");
  assert.strictEqual(zoneOf([0.55, 0.30]), "rollover");
  assert.strictEqual(zoneOf([0.45, 0.30]), "normal"); // 只回落 15 個百分點
  assert.strictEqual(zoneOf([-0.35]), "flush");
  assert.strictEqual(zoneOf([-0.2]), "deleveraging");
  assert.strictEqual(zoneOf([0.1]), "normal");
  for (const k of ["hot", "rollover", "flush", "deleveraging", "normal"]) assert.ok(F.FINRA_ZONES[k].label && F.FINRA_ZONES[k].action, k);
});

test("美股買回階段：年增率還是正的 → 最多第 1 批；轉負 → 第 2 批；≤ −30% → 第 3、4 批 (還要 SPY 站回 30 週線)", () => {
  assert.strictEqual(F.usBuybackStep(0.22).step, "positive");
  assert.strictEqual(F.usBuybackStep(0).step, "positive");
  assert.strictEqual(F.usBuybackStep(-0.05).step, "negative");
  assert.strictEqual(F.usBuybackStep(-0.3).step, "flush");
  for (const y of [0.2, -0.1, -0.4]) assert.ok(F.usBuybackStep(y).label && F.usBuybackStep(y).action);
  assert.strictEqual(F.finraGauge(months(13, (i) => (i < 12 ? 100 : 122))).buyback.step, "positive");
});

test("歷次股災的融資年增率低點 (1997–2026 FINRA 資料)", () => {
  const h = F.FINRA_HISTORY;
  assert.ok(h.length >= 7);
  for (const r of h) assert.ok(r.event && r.trough < 0 && /^\d{4}-\d{2}$/.test(r.month), r.event);
  assert.strictEqual(h.find((r) => r.event.includes("2008")).trough, -0.47);
});
