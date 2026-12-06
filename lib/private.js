/*
  私人模組載入器
  ==============
  交易相關的功能 (交易建議、長線計分卡、停損、下單機器人的交易指令) 放在 private/，
  不開源。開源版沒有這個資料夾，或設 PUBLIC_ONLY=1 模擬開源版 (測試兩種情況都要能跑)。
    load("server.js")  → module 或 null
  只有「那個檔案本身不存在」才回 null；私人模組自己 require 失敗之類的錯誤照樣丟出來。
*/
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "private");
const enabled = () => !process.env.PUBLIC_ONLY && fs.existsSync(DIR);

function load(rel) {
  if (!enabled()) return null;
  const file = path.join(DIR, rel);
  if (!fs.existsSync(file)) return null;
  return require(file);
}

module.exports = { DIR, enabled, load };
