/*
  金鑰改從 macOS 登入鑰匙圈讀，.env 不再放明文
  =============================================
  項目放在 service "stock-dashboard"、account = 環境變數名稱 (TELEGRAM_BOT_TOKEN、ANTHROPIC_API_KEY)。
  建立時加 -T /usr/bin/security，讓 security 指令不跳視窗就能讀 → launchd 背景排程也能用
  (登入狀態下鑰匙圈是解鎖的；FileVault 保護靜態資料)。
  順序：鑰匙圈 → .env → 沒有。

  手動新增 / 更新 (會提示輸入，不會留在 shell 歷史)：
    security add-generic-password -U -s stock-dashboard -a TELEGRAM_BOT_TOKEN -T /usr/bin/security -w
*/
const { execFileSync } = require("child_process");

const SERVICE = "stock-dashboard";

function getSecret(name, { exec = execFileSync } = {}) {
  try {
    const out = exec("/usr/bin/security", ["find-generic-password", "-s", SERVICE, "-a", name, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 });
    const v = String(out).replace(/\n$/, "");
    return v || null;
  } catch {
    return null;
  }
}

// 鑰匙圈有的就寫進 env (蓋過 .env)；回傳從鑰匙圈拿到的名稱
function fillEnv(names, { env = process.env, exec } = {}) {
  const got = [];
  for (const n of names) {
    const v = getSecret(n, { exec });
    if (v) { env[n] = v; got.push(n); }
  }
  return got;
}

module.exports = { SERVICE, getSecret, fillEnv };
