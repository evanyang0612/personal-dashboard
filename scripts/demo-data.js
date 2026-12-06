#!/usr/bin/env node
/*
  範例資料：沒接券商時，把 examples/data/portfolio.json 放到 public/data/ (已經有就不動)。
    npm run demo
*/
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const pairs = [["examples/data/portfolio.json", "public/data/portfolio.json"]];
for (const [src, dest] of pairs) {
  const to = path.join(ROOT, dest);
  if (fs.existsSync(to)) { console.log(`skip ${dest} (already exists)`); continue; }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(ROOT, src), to);
  console.log(`copied ${src} → ${dest}`);
}
