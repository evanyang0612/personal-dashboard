/*
  🇯🇵 永住申請檢查表：要交的文件清單 (公司員工、單獨申請、就勞類在留資格)。
  入管官網 (moj.go.jp/isa) 擋自動讀取，這份是照行政書士整理的清單 + 一般作法寫的；
  送件前請用入管官網的「提出書類チェックシート (就労資格)」對一次。check: true = 官方是否必附還要確認。
  name 裡的 {y} = 住民稅年數、{p} = 年金・健保年數 (跟著申請類別換)。
  fresh: true = 要發行後 3 個月內的文件。tracks = 只有這些類別要交 (沒寫 = 全部都要)。
  Loaded in the browser as window.RESIDENCY; required by test/residency.test.js.
*/
const TRACKS = {
  spouse: { label: "日本人／永住者的配偶者 (結婚滿 3 年、在日滿 1 年)", y: 3, p: 2 },
  std: { label: "一般 (在日 10 年、就勞 5 年以上)", y: 5, p: 2 },
  hsp70: { label: "高度人材 70 分以上・滿 3 年", y: 3, p: 2 },
  hsp80: { label: "高度人材 80 分以上・滿 1 年", y: 1, p: 1 },
};
const HSP = ["hsp70", "hsp80"];
const WORK = ["std", "hsp70", "hsp80"];

const DOC_GROUPS = [
  ["apply", "申請書・本人"],
  ["job", "工作"],
  ["tax", "稅金"],
  ["social", "年金・健保"],
  ["guarantor", "身元保證"],
  ["points", "高度人材積分"],
  ["spouseDocs", "配偶者要準備的"],
  ["marriage", "婚姻真實性 (工作簽轉永住時可能要)"],
  ["other", "其他"],
];

const DOCS = [
  // ── 申請書・本人 ──
  { id: "form", group: "apply", name: "永住許可申請書", where: "入管官網下載", note: "本人簽名" },
  { id: "photo", group: "apply", name: "写真 (縦4cm×横3cm)", where: "照相館／證件快照機", note: "3 個月內拍的、無帽、無背景；背面寫姓名，貼在申請書上", fresh: true },
  { id: "reason", group: "apply", tracks: WORK, name: "理由書", where: "自己寫", note: "說明為什麼要永住 (日文；用其他語言寫要附日譯)。就勞類是否必附請對官方清單，多數行政書士建議附上", check: true },
  { id: "koseki", group: "apply", tracks: ["spouse"], name: "身分関係を証明する資料 (配偶者の戸籍謄本〈全部事項証明書〉等)", where: "配偶者本籍地的市役所 (可郵寄申請；有マイナンバーカード可在超商印)", note: "配偶者是日本人：戸籍謄本，要看得到婚姻事項。配偶者是永住者：結婚證明書等", fresh: true },
  { id: "juminhyo", group: "apply", name: "住民票 (世帯全員・マイナンバー省略・続柄あり)", where: "市役所／支所 (或超商用マイナンバーカード)", note: "", fresh: true },
  { id: "passport", group: "apply", name: "パスポート (提示)", where: "本人", note: "窗口出示正本" },
  { id: "card", group: "apply", name: "在留カード (提示)", where: "本人", note: "窗口出示正本" },
  // ── 工作 ──
  { id: "zaishoku", group: "job", name: "在職証明書", where: "公司人資", note: "", fresh: true },
  // ── 稅金 ──
  { id: "kazei", group: "tax", name: "住民税の課税（又は非課税）証明書 直近{y}年分", where: "市役所／支所", note: "看得到每年總所得。哪一年的 1/1 住哪裡就向那個市町村申請 (搬過家要向舊住所申請)", fresh: true },
  { id: "nouzei", group: "tax", name: "住民税の納税証明書 直近{y}年分", where: "市役所／支所", note: "要寫明是哪些年度，不能有未繳", fresh: true },
  { id: "tsucho", group: "tax", name: "住民税を期限内に納めたことを証明する資料 (通帳の写し・領収証書)", where: "自己", note: "只有自己繳 (普通徴収) 的期間要附；薪水扣 (特別徴収) 的期間不用。遲繳會大扣分", check: true },
  { id: "kokuzei", group: "tax", name: "国税の納税証明書（その3）", where: "稅務署窗口或 e-Tax", note: "源泉所得税及び復興特別所得税・申告所得税及び復興特別所得税・消費税及び地方消費税・相続税・贈与税 5 項都要", fresh: true },
  // ── 年金・健保 ──
  { id: "nenkin", group: "social", name: "公的年金の納付状況 直近{p}年分", where: "ねんきんネット或年金事務所", note: "ねんきんネット「各月の年金記録」印出來，或年金事務所的「被保険者記録照会回答票」", fresh: true },
  { id: "kenpo", group: "social", name: "公的医療保険の加入・納付状況 直近{p}年分", where: "公司／健保組合；國保期間找市役所", note: "公司健保：資格確認書或資格情報のお知らせ的影本 (健康保険証已廢止)。有國保期間：国民健康保険料(税)納付証明書 + 收據" },
  // ── 身元保證 ──
  { id: "hosho", group: "guarantor", name: "身元保証書", where: "保證人簽名", note: "保證人要是日本人或永住者 (配偶者類別通常就由配偶者當保證人)" },
  { id: "hoshoId", group: "guarantor", name: "身元保証人の身分証明書 (運転免許証の写し等)", where: "保證人", note: "" },
  { id: "ryokai", group: "guarantor", name: "了解書", where: "入管官網下載", note: "本人簽名" },
  // ── 高度人材積分 ──
  { id: "points_now", group: "points", tracks: HSP, name: "ポイント計算表 (申請時点)", where: "入管官網下載", note: "現在的分數要達標" },
  { id: "points_past", group: "points", tracks: HSP, name: "ポイント計算表 ({y}年前の時点)", where: "入管官網下載", note: "{y} 年前那個時點也要達標" },
  { id: "points_proof", group: "points", tracks: HSP, name: "ポイントの疎明資料", where: "學校／公司／考試單位", note: "學位證明、職歷證明、年收 (源泉徴収票・課税証明)、日語檢定等，每個加分項都要有證明" },
  // ── 其他 ──
  // ── 配偶者要準備的 (官方寫「申請人及扶養申請人」；配偶者有收入的話，多數人兩人都附) ──
  { id: "spouseTax", group: "spouseDocs", tracks: ["spouse"], name: "配偶者の住民税課税・納税証明書 直近{y}年分", where: "配偶者住所地的市役所", note: "配偶者扶養你或家計合算時要附；配偶者有工作的話一起附比較保險", check: true, fresh: true },
  { id: "spouseKokuzei", group: "spouseDocs", tracks: ["spouse"], name: "配偶者の国税納税証明書（その3）", where: "稅務署或 e-Tax", note: "同本人那份的 5 項稅目", check: true, fresh: true },
  { id: "spouseTsucho", group: "spouseDocs", tracks: ["spouse"], name: "配偶者の預貯金通帳の写し", where: "配偶者", note: "網銀交易紀錄畫面印出也可以，但要印成不能改的 (不收 Excel)", check: true },
  { id: "spouseNenkin", group: "spouseDocs", tracks: ["spouse"], name: "配偶者の年金記録 直近{p}年分", where: "ねんきんネット", note: "「各月の年金記録」畫面印出", check: true, fresh: true },
  { id: "spouseKenpo", group: "spouseDocs", tracks: ["spouse"], name: "配偶者の公的医療保険の加入状況", where: "配偶者", note: "資格確認書或資格情報のお知らせ的影本", check: true },
  // ── 婚姻真實性：現在是工作簽、用配偶者條件申請時，入管沒審過婚姻，可能要求補交 ──
  { id: "shitsumonsho", group: "marriage", tracks: ["spouse"], name: "質問書 (交際の経緯)", where: "入管官網下載 (日本人の配偶者等用)", note: "認識經過、交往、求婚、結婚、雙方家人是否知道、溝通語言等。有人被要求補交；主動附上可以少一次補件", check: true },
  { id: "couplePhotos", group: "marriage", tracks: ["spouse"], name: "夫婦のスナップ写真 (数枚)", where: "自己", note: "不同時期、地點的合照 (交往、婚禮、旅行、跟家人)，背面或旁邊註明日期地點", check: true },
  { id: "assets", group: "other", name: "資産を証明する資料 (預貯金通帳の写し等)", where: "自己", note: "證明生活穩定。配偶者類別的官方清單有列存摺影本 (分享文是印 1 年份)；網銀畫面印出也可以", check: true },
  { id: "fee", group: "other", name: "手数料 (許可時に納付)", where: "許可通知後", note: "2026/10/1 起調漲，金額請看入管官網「手数料」頁 (調漲前窗口 10,000 円)", check: true },
];

const fill = (s, track) => {
  const t = TRACKS[track] || TRACKS.std;
  return String(s || "").replace(/\{y\}/g, t.y).replace(/\{p\}/g, t.p);
};
const docsFor = (track) => DOCS.filter((d) => !d.tracks || d.tracks.includes(track));
const docName = (d, track) => fill(d.name, track);
const docNote = (d, track) => fill(d.note, track);

// 取得日 (YYYY-MM-DD) 到今天超過 3 個月 → 過期 (只看 fresh 的文件)
function isStale(doc, date, today) {
  if (!doc.fresh || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return false;
  const [y, m, d] = date.split("-").map(Number);
  const limit = new Date(Date.UTC(y, m - 1 + 3, d)).toISOString().slice(0, 10);
  return today > limit;
}

const RESIDENCY = { TRACKS, DOC_GROUPS, DOCS, docsFor, docName, docNote, isStale };
if (typeof window !== "undefined") window.RESIDENCY = RESIDENCY;
if (typeof module !== "undefined") module.exports = RESIDENCY;
