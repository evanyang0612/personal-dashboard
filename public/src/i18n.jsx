// ── 介面語言 (中文 / English) ────────────────────────────────────────────────
// 用中文原文當 key：t("今天行程") → 中文介面原樣、英文介面查 I18N_EN (public/i18n-en.js)；
// 查不到就顯示中文 (不會空白)。test/i18n.test.js 會檢查每個 t("…") 都有英文。
// 語言：自己選過的 (localStorage) > 瀏覽器語言 (zh* → 中文，其他 → English)。
const LANG_KEY = "dashboard.lang";
function detectLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {}
  return /^zh/i.test(navigator.language || "") ? "zh" : "en";
}
let LANG = detectLang();
document.documentElement.lang = LANG === "zh" ? "zh-Hant" : "en";
// t("今天 {n} 個", { n: 3 }) — {名稱} 換成 vars 的值
function t(zh, vars) {
  let s = LANG === "zh" ? zh : ((window.I18N_EN || {})[zh] ?? zh);
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}
// 模組載入時就要定好的文字 (頁籤名稱、快捷列…) 用 tk("…") 標記：只回傳原文當 key，畫面上再 t(key)。
// 這樣切語言時跟著變；測試也會檢查 tk("…") 有英文。
const tk = (zh) => zh;

// 切語言不重新載入 (重新載入會把音樂播放器關掉)：改全域 LANG，通知根元件 (App 用 useLang) 整個重畫。
// 播放器等元件不會被卸載，狀態都保留。
const langListeners = new Set();
function setLang(l) {
  try { localStorage.setItem(LANG_KEY, l); } catch {}
  LANG = l;
  document.documentElement.lang = l === "zh" ? "zh-Hant" : "en";
  langListeners.forEach((fn) => fn(l));
}
function useLang() {
  const [lang, set] = useState(LANG);
  useEffect(() => { langListeners.add(set); return () => langListeners.delete(set); }, []);
  return lang;
}

// 星期 / 日期標籤 (依介面語言)
const WD_ZH = "日一二三四五六";
const WD_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const wdName = (iso) => {
  const d = new Date(iso + "T00:00:00Z").getUTCDay();
  return LANG === "zh" ? WD_ZH[d] : WD_EN[d];
};
// 今天 / 明天 / 11/27（五）↔ Today / Tomorrow / Fri 11/27
function dayName(iso, today) {
  const tomorrow = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  if (iso === today) return t("今天");
  if (iso === tomorrow) return t("明天");
  const md = `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
  return LANG === "zh" ? `${md}（${wdName(iso)}）` : `${wdName(iso)} ${md}`;
}
// 2026-11 → 11 月 / November
const monthName = (ym) => (LANG === "zh" ? `${+ym.slice(5, 7)} 月`
  : new Date(ym.slice(0, 7) + "-01T00:00:00Z").toLocaleString("en", { month: "long", timeZone: "UTC" }));
