/*
  開源版 (沒有 public/src/private/) 的畫面不能用到只在私人檔案定義的元件，
  否則整頁 ReferenceError 變空白。私人元件要用 typeof X !== "undefined" 包起來。
*/
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "public", "src");
const read = (f) => fs.readFileSync(f, "utf8");
const publicFiles = fs.readdirSync(SRC).filter((f) => f.endsWith(".jsx")).map((f) => path.join(SRC, f));
const privateDir = path.join(SRC, "private");
const privateFiles = fs.existsSync(privateDir)
  ? fs.readdirSync(privateDir).filter((f) => f.endsWith(".jsx")).map((f) => path.join(privateDir, f))
  : [];

const defined = (files) => {
  const names = new Set();
  for (const f of files) for (const m of read(f).matchAll(/(?:function|const|let|var)\s+([A-Z]\w*)/g)) names.add(m[1]);
  return names;
};

test("公開的 jsx 不會直接用到只在 private/ 定義的元件", () => {
  const pub = defined(publicFiles);
  const priv = [...defined(privateFiles)].filter((n) => !pub.has(n));
  const bad = [];
  for (const f of publicFiles) {
    const src = read(f);
    for (const name of priv) {
      // <Name 出現、但同一行沒有 typeof Name 的防護
      for (const line of src.split("\n")) {
        if (new RegExp(`<${name}[\\s/>]`).test(line) && !line.includes(`typeof ${name}`)) bad.push(`${path.basename(f)}: <${name}>`);
      }
    }
  }
  assert.deepStrictEqual(bad, []);
});
