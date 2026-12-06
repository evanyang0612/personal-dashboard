/*
  lib/spending.js 的單元測試 — node --test test/*.test.js
  家庭支出：信用卡明細 CSV 解析 → 去重 → 分類 → 每月彙總。
*/

const test = require("node:test");
const assert = require("node:assert");

const S = require("../lib/spending");

// ── 編碼 ────────────────────────────────────────────────────────────────────
test("decode：UTF-8 (含 BOM) 照讀", () => {
  const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("消費日,金額\n", "utf8")]);
  assert.strictEqual(S.decode(buf), "消費日,金額\n");
});

test("decode：台灣網銀常見的 Big5 也能讀", () => {
  // 「消費日」的 Big5 編碼
  const big5 = Buffer.from([0xae, 0xf8, 0xb6, 0x4f, 0xa4, 0xe9]);
  assert.strictEqual(S.decode(big5), "消費日");
});

// ── CSV ─────────────────────────────────────────────────────────────────────
test("parseCSV：引號內的逗號與換行、CRLF", () => {
  const rows = S.parseCSV('a,"1,234",c\r\n"x\ny",2,\r\n');
  assert.deepStrictEqual(rows, [["a", "1,234", "c"], ["x\ny", "2", ""]]);
});

// ── 欄位值 ──────────────────────────────────────────────────────────────────
test("parseDate：西元、民國、各種分隔", () => {
  assert.strictEqual(S.parseDate("2026/10/05"), "2026-10-05");
  assert.strictEqual(S.parseDate("2026-1-5"), "2026-01-05");
  assert.strictEqual(S.parseDate("115/10/05"), "2026-10-05");
  assert.strictEqual(S.parseDate("1151005"), "2026-10-05");
  assert.strictEqual(S.parseDate("20261005"), "2026-10-05");
  assert.strictEqual(S.parseDate("小計"), null);
});

test("parseAmount：千分位、NT$、負號、括號", () => {
  assert.strictEqual(S.parseAmount("1,234"), 1234);
  assert.strictEqual(S.parseAmount("NT$ 99"), 99);
  assert.strictEqual(S.parseAmount("-350"), -350);
  assert.strictEqual(S.parseAmount("(350)"), -350);
  assert.strictEqual(S.parseAmount(""), null);
});

// ── 明細解析 ────────────────────────────────────────────────────────────────
const ESUN_CSV = [
  "玉山銀行信用卡帳單明細",
  "帳單年月,2026/10",
  "",
  "消費日,入帳日,消費明細,卡號末四碼,外幣金額,新臺幣金額",
  "2026/09/28,2026/09/30,全聯福利中心台北民生,1234,,\"1,280\"",
  "2026/09/28,2026/09/30,全聯福利中心台北民生,1234,,\"1,280\"",
  "2026/09/29,2026/10/01,UBER *EATS HELP.UBER.COM,1234,USD 12.50,405",
  "2026/03/15,2026/10/05,APPLE STORE 分期 第08/12期,1234,,\"3,000\"",
  "2026/10/02,2026/10/03,全聯福利中心台北民生 退貨,1234,,-280",
  "2026/10/10,2026/10/10,感謝您的繳款,,,\"-25,000\"",
  "本期應繳總額,,,,,\"30,000\"",
].join("\n");

test("parseStatement：自己找表頭，跳過帳單抬頭與小計列", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  assert.strictEqual(txs.length, 6);
  assert.deepStrictEqual(
    { date: txs[0].date, desc: txs[0].desc, amount: txs[0].amount, source: txs[0].source },
    { date: "2026-09-28", desc: "全聯福利中心台北民生", amount: 1280, source: "esun" },
  );
});

test("parseStatement：外幣消費取新臺幣金額，不取外幣欄", () => {
  const uber = S.parseStatement(ESUN_CSV, { source: "esun" }).find((t) => /UBER/.test(t.desc));
  assert.strictEqual(uber.amount, 405);
});

test("parseStatement：同一天同店同金額的兩筆不會被當成重複 (id 不同)", () => {
  const [a, b] = S.parseStatement(ESUN_CSV, { source: "esun" });
  assert.notStrictEqual(a.id, b.id);
});

test("parseStatement：繳款列標成 payment，退貨是負數消費", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  assert.strictEqual(txs.find((t) => /繳款/.test(t.desc)).kind, "payment");
  const refund = txs.find((t) => /退貨/.test(t.desc));
  assert.strictEqual(refund.kind, "spend");
  assert.strictEqual(refund.amount, -280);
});

test("parseStatement：分期付款算在入帳那個月，不是原始消費月", () => {
  const inst = S.parseStatement(ESUN_CSV, { source: "esun" }).find((t) => /分期/.test(t.desc));
  assert.strictEqual(inst.installment, true);
  assert.strictEqual(inst.month, "2026-10");
  const normal = S.parseStatement(ESUN_CSV, { source: "esun" })[0];
  assert.strictEqual(normal.month, "2026-09");
});

test("parseStatement：台新常見表頭 (交易日期 / 交易說明 / 金額) 也認得", () => {
  const csv = "交易日期,記帳日期,交易說明,金額\n115/10/03,115/10/04,7-ELEVEN 民生門市,85\n";
  const [t] = S.parseStatement(csv, { source: "taishin" });
  assert.deepStrictEqual([t.date, t.desc, t.amount], ["2026-10-03", "7-ELEVEN 民生門市", 85]);
});

test("parseStatement：找不到表頭就丟錯 (而不是默默回空陣列)", () => {
  assert.throws(() => S.parseStatement("a,b,c\n1,2,3\n", { source: "esun" }), /表頭/);
});

// ── 合併去重 ────────────────────────────────────────────────────────────────
test("mergeTransactions：重複匯入同一份檔不會變兩倍", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  const once = S.mergeTransactions([], txs);
  const twice = S.mergeTransactions(once.list, txs);
  assert.strictEqual(once.added, 6);
  assert.strictEqual(twice.added, 0);
  assert.strictEqual(twice.list.length, 6);
});

// ── 商店名稱正規化 ──────────────────────────────────────────────────────────
test("merchantKey：去掉門市、刷卡流水號、網址、全形，讓同一家店共用一條規則", () => {
  assert.strictEqual(S.merchantKey("7-ELEVEN 民生門市"), S.merchantKey("7-ELEVEN 南京門市"));
  assert.strictEqual(S.merchantKey("ＮＥＴＦＬＩＸ"), S.merchantKey("Netflix"));
  assert.strictEqual(S.merchantKey("UBER *EATS HELP.UBER.COM"), S.merchantKey("UBER *EATS 8005928996"));
  assert.notStrictEqual(S.merchantKey("UBER *EATS"), S.merchantKey("UBER *TRIP"));
});

test("merchantKey：店名本身就是網址 (NETFLIX.COM) 不能被清成空字串", () => {
  assert.ok(S.merchantKey("NETFLIX.COM").startsWith("NETFLIX"));
  const rules = S.rulesFromLLM({}, [{ desc: "NETFLIX.COM", merchant: "NETFLIX", category: "訂閱" }]);
  assert.strictEqual(S.findRule(rules, "NETFLIX.COM").category, "訂閱");
});

test("findRule：規則用品牌前綴比對，分店名不同也吃得到；最長前綴優先", () => {
  const rules = {
    [S.merchantKey("全聯福利中心")]: { category: "日用品", by: "llm" },
    [S.merchantKey("UBER")]: { category: "交通", by: "llm" },
    [S.merchantKey("UBER *EATS")]: { category: "餐飲", by: "llm" },
  };
  assert.strictEqual(S.findRule(rules, "全聯福利中心新店中正").category, "日用品");
  assert.strictEqual(S.findRule(rules, "UBER *EATS 8005928996").category, "餐飲");
  assert.strictEqual(S.findRule(rules, "UBER *TRIP").category, "交通");
  assert.strictEqual(S.findRule(rules, "家樂福"), null);
});

test("rulesFromLLM：LLM 給的品牌名必須是原文開頭，不是就退回整串名稱", () => {
  const rules = S.rulesFromLLM({}, [
    { desc: "全聯福利中心台北民生", merchant: "全聯福利中心", category: "日用品" },
    { desc: "麥當勞台北南京", merchant: "McDonald's", category: "餐飲" },
    { desc: "怪東西", merchant: "怪東西", category: "外星人" },
  ]);
  assert.strictEqual(rules[S.merchantKey("全聯福利中心")].category, "日用品");
  assert.strictEqual(rules[S.merchantKey("麥當勞台北南京")].category, "餐飲");
  assert.strictEqual(rules[S.merchantKey("怪東西")].category, "其他");
  assert.strictEqual(rules[S.merchantKey("全聯福利中心")].by, "llm");
});

// ── 分類 ────────────────────────────────────────────────────────────────────
test("applyRules：使用者規則優先；沒規則的列出待分類商店", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  const rules = {
    [S.merchantKey("全聯福利中心")]: { category: "日用品", by: "llm" },
    [S.merchantKey("UBER *EATS")]: { category: "餐飲", by: "user" },
  };
  const { list, unknown } = S.applyRules(txs, rules);
  assert.strictEqual(list[0].category, "日用品");
  assert.strictEqual(list.find((t) => /UBER/.test(t.desc)).category, "餐飲");
  assert.ok(unknown.some((u) => /APPLE/.test(u.desc)));
  // 繳款不需要分類
  assert.ok(!unknown.some((u) => /繳款/.test(u.desc)));
});

test("applyRules：單筆手動指定 (override) 蓋過商店規則", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  txs[0].override = "娛樂";
  const { list } = S.applyRules(txs, { [S.merchantKey("全聯福利中心")]: { category: "日用品", by: "user" } });
  assert.strictEqual(list[0].category, "娛樂");
  assert.strictEqual(list[1].category, "日用品");
});

test("setRule：使用者改的不會被 LLM 覆蓋", () => {
  let rules = S.setRule({}, "全聯", "日用品", "user");
  rules = S.setRule(rules, "全聯", "餐飲", "llm");
  assert.strictEqual(rules[S.merchantKey("全聯")].category, "日用品");
  rules = S.setRule(rules, "全聯", "餐飲", "user");
  assert.strictEqual(rules[S.merchantKey("全聯")].category, "餐飲");
});

test("setRule：不在清單裡的分類拒絕", () => {
  assert.throws(() => S.setRule({}, "全聯", "外星人", "user"), /分類/);
});

// ── 彙總 ────────────────────────────────────────────────────────────────────
test("summarize：按月、按分類加總；退貨抵銷；繳款不算支出", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  const rules = {
    [S.merchantKey("全聯福利中心")]: { category: "日用品", by: "user" },
    [S.merchantKey("UBER *EATS")]: { category: "餐飲", by: "user" },
    [S.merchantKey("APPLE STORE 分期")]: { category: "3C家電", by: "user" },
  };
  const { list } = S.applyRules(txs, rules);
  const sep = S.summarize(list, "2026-09");
  assert.strictEqual(sep.total, 1280 * 2 + 405);
  assert.deepStrictEqual(sep.byCategory.map((c) => [c.category, c.amount]), [["日用品", 2560], ["餐飲", 405]]);
  const oct = S.summarize(list, "2026-10");
  // 分期 3000 + 退貨 -280 (退貨抵銷日用品)；繳款 -25000 不算
  assert.strictEqual(oct.total, 3000 - 280);
});

test("summarize：排除的交易不算進總額", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  txs[0].excluded = true;
  const { list } = S.applyRules(txs, {});
  assert.strictEqual(S.summarize(list, "2026-09").total, 1280 + 405);
});

test("months：列出有資料的月份 (新到舊)", () => {
  const txs = S.parseStatement(ESUN_CSV, { source: "esun" });
  assert.deepStrictEqual(S.months(txs), ["2026-10", "2026-09"]);
});

// ── PDF 帳單列 → 交易 (finalize) ────────────────────────────────────────────
const PDF_ROWS = [
  { date: "2026-11-11", postDate: "2026-11-13", desc: "TEST MART", amount: 198, card: "1111", origCurrency: "KRW", origAmount: 8000 },
  { date: "2026-11-11", postDate: "2026-11-13", desc: "國外交易服務費－198.00", amount: 3, card: "1111", origCurrency: "TWD", origAmount: 3, fee: true },
  { date: "2026-11-13", postDate: "2026-11-13", desc: "熊本熊卡日本消費2.5%現金回饋", amount: -500, card: "", origCurrency: "TWD", origAmount: -500, kind: "rebate" },
  { date: "2026-10-28", postDate: "2026-10-28", desc: "感謝您辦理本行自動轉帳繳款！", amount: -8000, card: "", origCurrency: "JPY", origAmount: -40050, kind: "payment" },
];

test("finalize：補 id / 月份；手續費記住是哪一筆的 (feeOf)", () => {
  const txs = S.finalize(PDF_ROWS, { source: "taishin" });
  assert.strictEqual(txs[1].feeOf, txs[0].id);
  assert.strictEqual(txs[0].month, "2026-11");
  assert.strictEqual(txs[0].kind, "spend");
  assert.strictEqual(txs[2].kind, "rebate");
  assert.strictEqual(txs[3].kind, "payment");
  assert.strictEqual(txs[0].origAmount, 8000);
});

test("applyRules：手續費跟著原消費的分類，不列入待分類", () => {
  const txs = S.finalize(PDF_ROWS, { source: "taishin" });
  const { list, unknown } = S.applyRules(txs, { [S.merchantKey("TEST MART")]: { category: "日用品", by: "user" } });
  assert.strictEqual(list[1].category, "日用品");
  assert.ok(!unknown.some((u) => /服務費/.test(u.desc)));
  assert.ok(!unknown.some((u) => /回饋/.test(u.desc)));
});

test("summarize：回饋不算支出，另外列出", () => {
  const txs = S.finalize(PDF_ROWS, { source: "taishin" });
  const { list } = S.applyRules(txs, { [S.merchantKey("TEST MART")]: { category: "日用品", by: "user" } });
  const nov = S.summarize(list, "2026-11");
  assert.strictEqual(nov.total, 201);
  assert.strictEqual(nov.rebates, -500);
});

test("applyRules：手續費排在原消費前面 (合併後重新排序) 也一樣跟著分類", () => {
  const txs = S.finalize(PDF_ROWS, { source: "taishin" }).reverse();
  const { list } = S.applyRules(txs, { [S.merchantKey("TEST MART")]: { category: "日用品", by: "user" } });
  assert.strictEqual(list.find((t) => t.feeOf).category, "日用品");
});

// ── 國外旅遊 ────────────────────────────────────────────────────────────────
// 住日本：日圓、臺幣是日常；其他幣別 (韓元…) 是出國，整筆算「旅遊」，
// 讓餐飲 / 日用品只反映日常開銷。網路訂閱 (美元計價) 例外。
const TRIP_ROWS = [
  { date: "2026-11-11", postDate: "2026-11-13", desc: "KOREA BBQ", amount: 800, txnCurrency: "KRW" },
  { date: "2026-11-11", postDate: "2026-11-13", desc: "國外交易服務費－800.00", amount: 12, fee: true },
  { date: "2026-11-12", postDate: "2026-11-13", desc: "OLIVE YOUNG", amount: 400, txnCurrency: "KRW" },
  { date: "2026-11-13", postDate: "2026-11-14", desc: "BUSAN METRO", amount: 30, txnCurrency: "KRW" },
  { date: "2026-11-12", postDate: "2026-11-13", desc: "DECODO.COM", amount: 90, txnCurrency: "USD" },
  { date: "2026-11-12", postDate: "2026-11-13", desc: "SAIZERIYA", amount: 900, txnCurrency: "JPY" },
];
const TRIP_RULES = {
  [S.merchantKey("KOREA BBQ")]: { category: "餐飲", by: "llm" },
  [S.merchantKey("DECODO.COM")]: { category: "訂閱", by: "llm" },
  [S.merchantKey("SAIZERIYA")]: { category: "餐飲", by: "llm" },
};

test("applyRules：非日圓/臺幣的消費算旅遊 (含手續費)；沒規則的也先算旅遊", () => {
  const { list, unknown } = S.applyRules(S.finalize(TRIP_ROWS, { source: "taishin" }), TRIP_RULES);
  const cat = (d) => list.find((t) => t.desc === d).category;
  assert.strictEqual(cat("KOREA BBQ"), "旅遊");
  assert.strictEqual(cat("國外交易服務費－800.00"), "旅遊");
  assert.strictEqual(cat("OLIVE YOUNG"), "旅遊");
  // 沒規則的仍送 LLM：萬一是美元計價的新網路服務，分成「訂閱」就不會被當旅遊
  assert.ok(unknown.some((u) => /OLIVE/.test(u.desc)));
  assert.strictEqual(cat("DECODO.COM"), "訂閱"); // 網路訂閱不是出國
  assert.strictEqual(cat("SAIZERIYA"), "餐飲"); // 日本是日常
  assert.strictEqual(list.find((t) => t.desc === "KOREA BBQ").trip, "KRW");
});

test("applyRules：旅遊的單筆手動指定仍然優先", () => {
  const txs = S.finalize(TRIP_ROWS, { source: "taishin" });
  txs[0].override = "餐飲";
  const { list } = S.applyRules(txs, TRIP_RULES);
  assert.strictEqual(list[0].category, "餐飲");
});

// ── 國內旅行：使用者標旅行期間 ──────────────────────────────────────────────
test("applyRules：落在旅行期間的日圓消費算旅遊；固定帳單 (手機、保險、訂閱) 不算", () => {
  const rows = [
    { date: "2026-12-20", postDate: "2026-12-22", desc: "SAIZERIYA", amount: 900, txnCurrency: "JPY" },
    { date: "2026-12-21", postDate: "2026-12-22", desc: "DOCOMO", amount: 2000, txnCurrency: "JPY" },
    { date: "2026-12-25", postDate: "2026-12-26", desc: "SAIZERIYA", amount: 700, txnCurrency: "JPY" },
  ];
  const rules = { ...TRIP_RULES, [S.merchantKey("DOCOMO")]: { category: "帳單繳費", by: "llm" } };
  const trips = [{ id: "t1", name: "北海道", from: "2026-12-20", to: "2026-12-24" }];
  const { list } = S.applyRules(S.finalize(rows, { source: "esun" }), rules, trips);
  assert.deepStrictEqual(list.map((t) => [t.category, t.trip]), [["旅遊", "北海道"], ["帳單繳費", null], ["餐飲", null]]);
});

test("addTrip / removeTrip：檢查日期，名稱必填", () => {
  let trips = S.addTrip([], { name: "北海道", from: "2026-12-20", to: "2026-12-24" });
  assert.strictEqual(trips.length, 1);
  assert.ok(trips[0].id);
  assert.throws(() => S.addTrip(trips, { name: "x", from: "2026-12-24", to: "2026-12-20" }), /日期/);
  assert.throws(() => S.addTrip(trips, { name: "", from: "2026-12-20", to: "2026-12-21" }), /名稱/);
  assert.deepStrictEqual(S.removeTrip(trips, trips[0].id), []);
});

test("applyRules：美元計價不自動算旅遊 (網路服務多半收美元；去美國玩請標旅行期間)", () => {
  const rows = [{ date: "2026-10-18", postDate: "2026-10-22", desc: "SOME SAAS.COM", amount: 97, txnCurrency: "USD" }];
  const { list } = S.applyRules(S.finalize(rows, { source: "esun" }), { [S.merchantKey("SOME SAAS.COM")]: { category: "其他", by: "llm" } });
  assert.strictEqual(list[0].category, "其他");
  const trips = [{ id: "t", name: "夏威夷", from: "2026-10-15", to: "2026-10-20" }];
  assert.strictEqual(S.applyRules(S.finalize(rows, { source: "esun" }), {}, trips).list[0].category, "旅遊");
});

test("applyRules：單筆外幣 (一次性網路購買) 不算出國；一週內同幣別 3 筆以上才算", () => {
  const rows = [
    { date: "2026-11-17", postDate: "2026-11-19", desc: "EU SERVICE", amount: 1500, txnCurrency: "EUR" },
    { date: "2026-12-01", postDate: "2026-12-03", desc: "PARIS CAFE", amount: 300, txnCurrency: "EUR" },
    { date: "2026-12-02", postDate: "2026-12-03", desc: "LOUVRE", amount: 700, txnCurrency: "EUR" },
    { date: "2026-12-04", postDate: "2026-12-05", desc: "METRO PARIS", amount: 80, txnCurrency: "EUR" },
  ];
  const rules = { [S.merchantKey("EU SERVICE")]: { category: "其他", by: "llm" } };
  const { list } = S.applyRules(S.finalize(rows, { source: "taishin" }), rules);
  assert.deepStrictEqual(list.map((t) => t.category), ["其他", "旅遊", "旅遊", "旅遊"]);
});

// ── 手動記帳 (現金 / 銀行轉帳：信用卡帳單看不到的支出) ──────────────────────
test("manualTx：現金/轉帳一筆 → 交易格式，分類直接定 (不走店家規則)", () => {
  const t = S.manualTx({ date: "2025-05-04", desc: "鴻裕鐘錶（轉帳）", amount: 200000, currency: "TWD", category: "服飾美容", method: "transfer" }, { id: "m1" });
  assert.deepStrictEqual(
    [t.id, t.source, t.method, t.month, t.amount, t.kind, t.override, t.card],
    ["m1", "manual", "transfer", "2025-05", 200000, "spend", "服飾美容", ""],
  );
  assert.ok(!t.origCurrency);
});

test("manualTx：日圓要給匯率，換成臺幣並保留原幣", () => {
  const t = S.manualTx({ date: "2026-11-20", desc: "拉麵", amount: 1200, currency: "JPY", category: "餐飲", method: "cash" }, { id: "m2", fxRate: 0.21 });
  assert.deepStrictEqual([t.amount, t.origCurrency, t.origAmount, t.fxRate, t.txnCurrency], [252, "JPY", 1200, 0.21, "JPY"]);
  assert.throws(() => S.manualTx({ date: "2026-11-20", desc: "拉麵", amount: 1200, currency: "JPY", category: "餐飲", method: "cash" }, { id: "m3" }), /匯率/);
});

test("manualTx：欄位檢查 (日期、說明、金額、分類、付款方式)", () => {
  const ok = { date: "2026-11-20", desc: "x", amount: 100, currency: "TWD", category: "餐飲", method: "cash" };
  const bad = (patch, re) => assert.throws(() => S.manualTx({ ...ok, ...patch }, { id: "m" }), re);
  bad({ date: "2026/11/20" }, /日期/);
  bad({ desc: "  " }, /說明/);
  bad({ amount: 0 }, /金額/);
  bad({ amount: "abc" }, /金額/);
  bad({ category: "亂寫" }, /分類/);
  bad({ method: "card" }, /付款方式/);
  bad({ currency: "EUR" }, /幣別/);
});

test("upsertManual / removeManual：新增、用 id 改、刪除；不能動到信用卡交易", () => {
  const card = { id: "c1", source: "esun", date: "2026-11-01", desc: "A", amount: 10, kind: "spend" };
  const m = S.manualTx({ date: "2026-11-02", desc: "早餐", amount: 80, currency: "TWD", category: "餐飲", method: "cash" }, { id: "m1" });
  let txs = S.upsertManual([card], m);
  assert.deepStrictEqual(txs.map((t) => t.id), ["m1", "c1"]); // 依日期新到舊
  txs = S.upsertManual(txs, { ...m, amount: 90 });
  assert.strictEqual(txs.length, 2);
  assert.strictEqual(txs.find((t) => t.id === "m1").amount, 90);
  assert.throws(() => S.upsertManual(txs, { ...m, id: "c1" }), /信用卡/);
  assert.deepStrictEqual(S.removeManual(txs, "m1").map((t) => t.id), ["c1"]);
  assert.throws(() => S.removeManual(txs, "c1"), /信用卡/);
});

test("手動記帳也算進月份統計", () => {
  const m = S.manualTx({ date: "2025-05-04", desc: "錶（轉帳）", amount: 200000, currency: "TWD", category: "服飾美容", method: "transfer" }, { id: "m1" });
  const { list } = S.applyRules([m], {}, []);
  const s = S.summarize(list, "2025-05");
  assert.deepStrictEqual([s.total, s.byCategory[0].category], [200000, "服飾美容"]);
});

test("禮物：使用者可以用的分類，但 Haiku 只看店名猜不出是不是送人 → LLM 給禮物一律當其他", () => {
  assert.ok(S.CATEGORIES.includes("禮物"));
  assert.ok(!S.LLM_CATEGORIES.includes("禮物"));
  const rules = S.rulesFromLLM({}, [{ desc: "CARTIER GINZA", merchant: "CARTIER", category: "禮物" }]);
  assert.strictEqual(S.findRule(rules, "CARTIER GINZA").category, "其他");
  const m = S.manualTx({ date: "2025-05-04", desc: "錶", amount: 1, currency: "TWD", category: "禮物", method: "transfer" }, { id: "m" });
  assert.strictEqual(m.override, "禮物");
});

test("國外交易服務費：主消費在旅行中但被手動改了分類 → 手續費跟著主消費最後的分類", () => {
  const rows = [
    { date: "2025-05-07", desc: "SHOP A", amount: 100, txnCurrency: "HKD" },
    { date: "2025-05-07", desc: "國外交易服務費", amount: 2, txnCurrency: "HKD", fee: true },
    { date: "2025-05-07", desc: "SHOP B", amount: 100, txnCurrency: "HKD" },
    { date: "2025-05-08", desc: "SHOP C", amount: 100, txnCurrency: "HKD" },
  ];
  const txs = S.finalize(rows, { source: "taishin" });
  txs[0].override = "禮物";
  const { list } = S.applyRules(txs, {}, []);
  const fee = list.find((t) => t.feeOf);
  assert.strictEqual(list.find((t) => t.desc === "SHOP A").category, "禮物");
  assert.strictEqual(fee.category, "禮物");
  assert.strictEqual(list.find((t) => t.desc === "SHOP B").category, "旅遊");
});

// ── 嘉信 (Charles Schwab) 證券帳戶的金融卡：ATM 提款 + 刷卡 ──────────────────
const SCHWAB_ITEMS = [
  { activityId: 1, type: "CASH_DISBURSEMENT", tradeDate: "2026-10-27T04:00:00+0000", description: "ATME65 FAMILYMART YATS KUMAMOTO", netAmount: -193.64 },
  { activityId: 2, type: "JOURNAL", tradeDate: "2026-10-27T04:00:00+0000", description: "SCHWAB ATM REBATE ATM SURCHARGE WAIVED", netAmount: 1.41 },
  { activityId: 3, type: "CASH_DISBURSEMENT", tradeDate: "2026-11-02T05:00:00+0000", description: "VISA PURCHASE AEON MALL YATSUSHIRO", netAmount: -52.3 },
  { activityId: 4, type: "TRADE", tradeDate: "2026-11-03T05:00:00+0000", description: "APPLE INC", netAmount: -2500 },
  { activityId: 5, type: "JOURNAL", tradeDate: "2026-11-10T05:00:00+0000", description: "TRF FUNDS TO TYPE 2", netAmount: -58432.67 },
  { activityId: 6, type: "DIVIDEND_OR_INTEREST", tradeDate: "2026-11-12T05:00:00+0000", description: "MICROSOFT CORP", netAmount: 12 },
  { activityId: 7, type: "JOURNAL", tradeDate: "2026-11-16T05:00:00+0000", description: "APPLE INC", netAmount: -4.05 },
];

test("schwabRows：只取 ATM 提款、刷卡、ATM 手續費退還；股票、股息、內部轉帳不算", () => {
  const rows = S.schwabRows(SCHWAB_ITEMS, { fx: () => 150 });
  assert.deepStrictEqual(rows.map((r) => [r.date, r.desc, r.kind || "spend", r.method || ""]), [
    ["2026-10-27", "ATME65 FAMILYMART YATS KUMAMOTO", "spend", "atm"],
    ["2026-10-27", "SCHWAB ATM REBATE ATM SURCHARGE WAIVED", "rebate", ""],
    ["2026-11-02", "VISA PURCHASE AEON MALL YATSUSHIRO", "spend", ""],
  ]);
});

test("schwabRows：美元依當天匯率換臺幣，支出為正、退還為負，保留原幣", () => {
  const rows = S.schwabRows(SCHWAB_ITEMS, { fx: (ccy, d) => (ccy === "USD" && d === "2026-10-27" ? 32 : 31) });
  const atm = rows[0];
  assert.strictEqual(atm.amount, Math.round(193.64 * 32));
  assert.deepStrictEqual([atm.origCurrency, atm.origAmount, atm.fxRate], ["USD", 193.64, 32]);
  assert.strictEqual(rows[1].amount, -Math.round(1.41 * 32));
});

test("schwabRows：沒有匯率就丟錯 (不要用 0 元默默記進去)", () => {
  assert.throws(() => S.schwabRows(SCHWAB_ITEMS, { fx: () => null }), /匯率/);
});

test("applyRules：嘉信 ATM 提款自動歸「現金提領」，不丟給 Haiku 也不算旅遊", () => {
  const txs = S.finalize(S.schwabRows(SCHWAB_ITEMS, { fx: () => 32 }), { source: "schwab" });
  const { list, unknown } = S.applyRules(txs, {}, [{ name: "九州", from: "2026-10-26", to: "2026-10-28" }]);
  const atm = list.find((t) => t.method === "atm");
  assert.strictEqual(atm.category, "現金提領");
  assert.strictEqual(atm.trip, null);
  assert.ok(!unknown.some((u) => /FAMILYMART/.test(u.desc)));
  assert.ok(unknown.some((u) => /AEON/.test(u.desc)), "一般刷卡還是照店家分類");
  assert.ok(!S.LLM_CATEGORIES.includes("現金提領"));
});

// 嘉信網站「History → Export」的 CSV (API 只給近期，舊的靠這個補)
const SCHWAB_CSV = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"11/20/2026","Buy","BOXX","ALPHA ARCHITECT 1-3 MONTH BOX ETF","700","$119.10","","-$83370.00"
"10/27/2026 as of 10/25/2026","ATM Withdrawal","","ATME65 FAMILYMART YATS KUMAMOTO","","","","-$193.64"
"10/27/2026 as of 10/25/2026","Schwab ATM Rebate","","SCHWAB ATM REBATE ATM SURCHARGE WAIVED","","","","$1.41"
"09/25/2025 as of 09/24/2025","ATM Withdrawal","","ATM9793 FAMILYMART SENC KUMAMOTO","","","","-$275.77"
"09/25/2025 as of 09/24/2025","ATM Withdrawal","","ATM9793 FAMILYMART SENC KUMAMOTO","","","","-$275.77"
"05/28/2026","MoneyLink Transfer","","Tfr UMB BANK NATIONAL","","","","-$28000.00"
"01/02/2026","Wire Sent","","WIRED FUNDS DISBURSED","","","","-$83324.00"
"01/02/2026","Service Fee","","WIRED FUNDS FEE","","","","-$15.00"
`;

test("schwabCsvItems：CSV 轉成跟 API 一樣的格式；只留 ATM 提款 / 退費，匯款、買賣不算", () => {
  const rows = S.schwabRows(S.schwabCsvItems(SCHWAB_CSV), { fx: () => 32 });
  assert.deepStrictEqual(rows.map((r) => [r.date, r.desc, r.origAmount, r.kind || r.method]), [
    ["2025-09-25", "ATM9793 FAMILYMART SENC KUMAMOTO", 275.77, "atm"],
    ["2025-09-25", "ATM9793 FAMILYMART SENC KUMAMOTO", 275.77, "atm"],
    ["2026-10-27", "ATME65 FAMILYMART YATS KUMAMOTO", 193.64, "atm"],
    ["2026-10-27", "SCHWAB ATM REBATE ATM SURCHARGE WAIVED", 1.41, "rebate"],
  ]);
});

test("schwabCsvItems：跟 API 抓到的同一筆 id 相同 (重複匯入不會算兩次)；同天同額兩筆仍是兩筆", () => {
  const fx = { fx: () => 32 };
  const fromCsv = S.finalize(S.schwabRows(S.schwabCsvItems(SCHWAB_CSV), fx), { source: "schwab" });
  const fromApi = S.finalize(S.schwabRows(SCHWAB_ITEMS.slice(0, 2), fx), { source: "schwab" });
  const merged = S.mergeTransactions(fromApi, fromCsv);
  assert.strictEqual(merged.added, 2, "只有 2025-09 的兩筆是新的");
  assert.strictEqual(new Set(fromCsv.map((t) => t.id)).size, 4);
});
