/*
  介面翻譯：public/src/*.jsx 裡每個 t("…") 都要在 public/i18n-en.js 有英文；對照表不能有用不到的舊 key
*/
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { ui: UI, all: EN } = require("../public/i18n-en.js");

const SRC = path.join(__dirname, "..", "public", "src");
const keys = new Map(); // key → 第一次出現的位置
for (const f of fs.readdirSync(SRC).filter((x) => x.endsWith(".jsx"))) {
  // 整行註解不算 (保留換行，行號才對)
  const text = fs.readFileSync(path.join(SRC, f), "utf8").replace(/^\s*\/\/.*$/gm, "");
  for (const m of text.matchAll(/\bt[k]?\(\s*"((?:[^"\\]|\\.)*)"/g)) {
    const k = JSON.parse(`"${m[1]}"`);
    if (!keys.has(k)) keys.set(k, `${f}:${text.slice(0, m.index).split("\n").length}`);
  }
}

test("每個 t(\"…\") 都有英文翻譯", () => {
  const missing = [...keys].filter(([k]) => !(k in EN)).map(([k, where]) => `${where}  ${k}`);
  assert.deepStrictEqual(missing, []);
});

test("英文不能還有中文、{變數} 要跟中文一致", () => {
  const bad = [];
  const allowZh = /\/todo|生活|工作/; // Telegram 指令本身要打中文關鍵字
  for (const [zh, en] of Object.entries(EN)) {
    if (/[\u4e00-\u9fff]/.test(en) && !allowZh.test(en)) bad.push(`還有中文：${zh} → ${en}`);
    const vz = [...zh.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    const ve = [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    if (vz !== ve) bad.push(`變數不一致：${zh} → ${en}`);
  }
  assert.deepStrictEqual(bad, []);
});

test("介面對照表沒有用不到的 key (data 是資料值，不檢查)", () => {
  assert.deepStrictEqual(Object.keys(UI).filter((k) => !keys.has(k)), []);
});
