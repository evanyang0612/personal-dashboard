/*
  lib/statement-pdf.js 的單元測試 — node --test test/*.test.js
  信用卡電子帳單 PDF (pdftotext -layout 之後的文字) → 交易。
  測試資料是仿照真實帳單版面的假資料 (商店、金額、卡號都是編的)。
*/

const test = require("node:test");
const assert = require("node:assert");

const P = require("../lib/statement-pdf");

const TAISHIN = `
                                               115年 11月 信用卡電子帳單
帳單結帳日                115/11/22
下列消費明細未載明交易地區與國別且非為外幣交易者，均為台灣地區之交易。
          入帳起息
 消費日                消費明細                         新臺幣金額 外幣折算日 消費地      幣別    外幣金額
             日
                    Richart卡(測試卡) (卡號末四碼:1111)
115/11/11 115/11/13 TEST MART 5630Busan                 198 1110 KR   KRW   8,000.00
115/11/11 115/11/13 國外交易服務費－198.00                        3
115/11/13 115/11/18 TEST CAFE BUSAN NBusan            1,093 1112 KR   KRW   43,900.00
115/11/15   115/11/18   UBER *TRIP HELP.UBER.CVorden   302   1114   NL   KRW   12,200.00
115/11/16 115/11/18 全聯福利中心台北民生                      1,280
115/11/17 115/11/19 測試商店退貨                               -120

【Richart卡本期消費回饋】切換刷方案累計17,228元
`;

test("detectBank：從帳單文字認出銀行", () => {
  assert.strictEqual(P.detectBank(TAISHIN + "台新銀行"), "taishin");
  assert.strictEqual(P.detectBank("玉山銀行\n這是您 2026年10月 信用卡帳單"), "esun");
  // 玉山同一封信裡的約定條款 / 會員權益 PDF 沒有帳單抬頭 → 不是帳單
  assert.strictEqual(P.detectBank("玉山卡約定條款 玉山銀行信用卡"), null);
  assert.strictEqual(P.detectBank("隨便一份文件"), null);
});

test("parseTaishin：民國日期、新臺幣金額欄、外幣原幣、卡號末四碼", () => {
  const txs = P.parseTaishin(TAISHIN);
  assert.strictEqual(txs.length, 6);
  assert.deepStrictEqual(
    { date: txs[0].date, postDate: txs[0].postDate, desc: txs[0].desc, amount: txs[0].amount, card: txs[0].card, cur: txs[0].origCurrency, orig: txs[0].origAmount },
    { date: "2026-11-11", postDate: "2026-11-13", desc: "TEST MART 5630Busan", amount: 198, card: "1111", cur: "KRW", orig: 8000 },
  );
  assert.strictEqual(txs[2].amount, 1093);
  assert.strictEqual(txs[3].desc, "UBER *TRIP HELP.UBER.CVorden"); // 欄位間距不一的那幾頁
  assert.strictEqual(txs[4].amount, 1280);
  assert.strictEqual(txs[5].amount, -120);
});

test("parseTaishin：國外交易服務費接在前一筆消費後面 (fee)", () => {
  const txs = P.parseTaishin(TAISHIN);
  assert.strictEqual(txs[1].fee, true);
  assert.strictEqual(txs[1].amount, 3);
  assert.ok(!txs[0].fee);
});

const ESUN = `
親愛的 測＊ 您好：
這是您 2026年10月 信用卡帳單，感謝您使用電子帳單讓地球更美麗，
                      2026/11/13                  20,000 / 200,000 元
        繳款幣別                 上期未繳餘額                   本期新增款項               本期應繳總金額                  本期最低應繳金額
         TWD                          -528                       -3,495             -4,023                      0
消費日        入帳日 消費明細                          消費地              外幣折算日        幣別          金額 繳款幣別          金額 行動支付
                   上期未繳金額：                                                                    TWD        -528
                   本期回饋／費用明細：
11/13      11/13   熊本熊卡日本消費2.5%現金回饋                                                           TWD      -3,568
                   本期消費明細：
                   卡號：1234-XXXX-XXXX-0001（測試卡－正卡）
10/22      10/27   測試玩樂股份有限公司－ＥＣ                                                            TWD          73
                   本期合計：                                                   TWD       -3,495
                   上期應繳金額：                                                 JPY   104,458.00
10/28              感謝您辦理本行自動轉帳繳款！                                          JPY   -40,050.00
                   卡號：1234-XXXX-XXXX-0001（測試卡－正卡）
12/30      01/05   TEST TELECOM      JP   MINATO-KU       01/02    JPY     2,753.00   JPY    2,753.00
                                                       -- 續下頁 --
消費日     入帳日 消費明細                          消費地              外幣折算日           幣別          金額 繳款幣別           金額 行動支付
09/30   10/19   國外交易服務費                                                                       JPY        41.00
10/07   10/14   FAMILY MART               JP   MINATO-KU      10/09        JPY       345.00   JPY       345.00   A
10/18   10/22   TEST.COM                  LT   VILNIUS        10/19        USD         3.00   JPY       474.00
10/22   10/29   TEST JET                  JP   NARITA         10/26   退貨   JPY   -70,260.00   JPY   -70,260.00
 11/03   11/10   國外交易服務費                                                           JPY        17.00
                 卡號：1234-XXXX-XXXX-0002（測試卡－附卡）
 11/08   11/13   UNIQLO             JP   YAMAGUCHI-SHI 11/10    JPY     3,980.00   JPY     3,980.00   A
                 本期合計：                                          JPY   772,728.00
`;

const fx = (ccy, date) => (ccy === "JPY" ? 0.2 : null);

test("parseEsun：只有月/日 → 依帳單月份推年份 (跨年的 12 月算前一年)", () => {
  const txs = P.parseEsun(ESUN, { fx });
  const tel = txs.find((t) => /TELECOM/.test(t.desc));
  // 帳單是 2026/10，12/30 不可能是 2026 年底 → 2025-12-30；01/05 入帳 → 2026-01-05
  assert.strictEqual(tel.date, "2025-12-30");
  assert.strictEqual(tel.postDate, "2026-01-05");
  const fm = txs.find((t) => /FAMILY/.test(t.desc));
  assert.strictEqual(fm.date, "2026-10-07");
});

test("parseEsun：日圓入帳 → 依匯率換成新臺幣，保留原幣", () => {
  const txs = P.parseEsun(ESUN, { fx });
  const fm = txs.find((t) => /FAMILY/.test(t.desc));
  assert.deepStrictEqual([fm.amount, fm.origCurrency, fm.origAmount, fm.fxRate], [69, "JPY", 345, 0.2]);
  // 美元消費以「繳款幣別」日圓入帳，換匯以日圓為準
  const usd = txs.find((t) => /TEST\.COM/.test(t.desc));
  assert.deepStrictEqual([usd.origCurrency, usd.origAmount], ["JPY", 474]);
  // 臺幣消費不換匯
  const tw = txs.find((t) => /測試玩樂/.test(t.desc));
  assert.deepStrictEqual([tw.amount, tw.origCurrency], [73, "TWD"]);
});

test("parseEsun：退貨是負數；繳款、現金回饋另外標記；合計列跳過", () => {
  const txs = P.parseEsun(ESUN, { fx });
  assert.strictEqual(txs.find((t) => /TEST JET/.test(t.desc)).origAmount, -70260);
  assert.strictEqual(txs.find((t) => /繳款/.test(t.desc)).kind, "payment");
  assert.strictEqual(txs.find((t) => /現金回饋/.test(t.desc)).kind, "rebate");
  assert.ok(!txs.some((t) => /合計|上期/.test(t.desc)));
  assert.strictEqual(txs.length, 10);
});

test("parseEsun：卡號末四碼跟著區段走 (正卡 / 附卡)", () => {
  const txs = P.parseEsun(ESUN, { fx });
  assert.strictEqual(txs.find((t) => /FAMILY/.test(t.desc)).card, "0001");
  assert.strictEqual(txs.find((t) => /UNIQLO/.test(t.desc)).card, "0002");
});

test("parseEsun：沒有匯率就丟錯，不要用 0 或原幣假裝是臺幣", () => {
  assert.throws(() => P.parseEsun(ESUN, { fx: () => null }), /匯率/);
});

test("parseEsun：國外交易服務費標成 fee", () => {
  const fee = P.parseEsun(ESUN, { fx }).find((t) => /服務費/.test(t.desc));
  assert.strictEqual(fee.fee, true);
});

test("fxDates：列出需要匯率的 (幣別, 日期)，讓 I/O 層先抓好", () => {
  const need = P.fxNeeds(ESUN);
  assert.ok(need.some((n) => n.currency === "JPY" && n.date === "2026-10-14"));
  assert.ok(!need.some((n) => n.currency === "TWD"));
});

test("交易原幣別 (txnCurrency)：台新取外幣欄、玉山取第一組幣別 (不是繳款幣別)", () => {
  const ts = P.parseTaishin(TAISHIN);
  assert.strictEqual(ts[0].txnCurrency, "KRW");
  assert.strictEqual(ts[4].txnCurrency, "TWD");
  const es = P.parseEsun(ESUN, { fx });
  assert.strictEqual(es.find((t) => /TEST\.COM/.test(t.desc)).txnCurrency, "USD");
  assert.strictEqual(es.find((t) => /FAMILY/.test(t.desc)).txnCurrency, "JPY");
  assert.strictEqual(es.find((t) => /測試玩樂/.test(t.desc)).txnCurrency, "TWD");
});

test("detectBank：存款「綜合對帳單」不是信用卡帳單 → null (不要誤匯入)", () => {
  assert.strictEqual(P.detectBank("台新銀行 綜合對帳單 2026年10月份 活期存款"), null);
  assert.strictEqual(P.detectBank("玉山銀行綜合對帳單 臺幣存款 交易明細"), null);
  // 防詐騙說明裡也會出現「信用卡卡號」
  assert.strictEqual(P.detectBank("台新銀行 綜合對帳單 不會要求您輸入帳號、信用卡卡號、密碼"), null);
  assert.strictEqual(P.detectBank("台新銀行 信用卡電子帳單"), "taishin");
});

test("parseEsun：Gmail 寄的版本抬頭是民國年 (這是您 115年07月) → 換成西元", () => {
  const txs = P.parseEsun(ESUN.replace("2026年10月", "115年10月"), { fx });
  assert.strictEqual(txs.find((t) => /FAMILY/.test(t.desc)).date, "2026-10-07");
  assert.strictEqual(txs.find((t) => /TELECOM/.test(t.desc)).date, "2025-12-30");
  assert.strictEqual(P.detectBank("這是您 115年07月 信用卡帳單"), "esun");
});

// 2024–2026 上半年的台新帳單：國內消費後面只有「消費地」國別、自動扣款的說明被拆成上下兩行
const TAISHIN_OLD = `
台新銀行
  消費日 入帳起息日 消費明細                       新臺幣金額 外幣折算日   消費地   幣別   外幣金額
                    台新銀行帳戶自動轉帳扣繳台新信
114/07/07 114/07/07                      -398
                    用卡款
                    FlyGo卡 測試 (卡號末四碼:2222)
 114/05/06 114/05/07 ＫＫ ｄａｙTAIPEI                    13        TW
 114/04/18 114/04/18 FlyGo 卡年費減免                 -4,500      TW
113/04/17   113/04/19   Global Blue Tax Free+42123     -8,418             SE
 114/05/07 114/05/09 FORTNUM AND MASONHONG K        364 0506   HK    HKD    94.00
`;

test("parseTaishin：國內消費只有國別欄 (TW) 也要讀到", () => {
  const txs = P.parseTaishin(TAISHIN_OLD);
  const kk = txs.find((t) => /ｄａｙ/.test(t.desc));
  assert.deepStrictEqual([kk.desc, kk.amount, kk.txnCurrency, kk.card], ["ＫＫ ｄａｙTAIPEI", 13, "TWD", "2222"]);
  assert.strictEqual(txs.find((t) => /年費減免/.test(t.desc)).amount, -4500);
  assert.strictEqual(txs.find((t) => /Global Blue/.test(t.desc)).amount, -8418);
  assert.strictEqual(txs.find((t) => /FORTNUM/.test(t.desc)).txnCurrency, "HKD");
  assert.strictEqual(txs.length, 5);
});

test("parseTaishin：說明拆成上下兩行的自動扣繳 → 接回來並標成繳款", () => {
  const pay = P.parseTaishin(TAISHIN_OLD)[0];
  assert.strictEqual(pay.desc, "台新銀行帳戶自動轉帳扣繳台新信用卡款");
  assert.strictEqual(pay.amount, -398);
  assert.strictEqual(pay.kind, "payment");
});
