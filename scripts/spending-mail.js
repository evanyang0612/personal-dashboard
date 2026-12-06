#!/usr/bin/env node
/*
  每日：Gmail 信用卡電子帳單 → 支出頁 (launchd com.example.spending-mail)
  ====================================================================
  1. scripts/fetch_statements.py 把新的帳單 PDF 下載到 data/spending/inbox/
  2. 逐一解析 (lib/spending-store.js importPdfFile：解密 → 認銀行 → 換匯 → 去重 → Haiku 分類)
  3. 成功的移到 data/spending/statements/<bank>/，失敗的留在 inbox 下次再試
  4. 嘉信證券帳戶的金融卡 (ATM 提款、刷卡) 用 Schwab API 抓近 60 天 (scripts/fetch_schwab_cash.py，
     借 stock-portfolio 的 venv + token)；SCHWAB_CASH_DAYS 可改天數 (最多 365，第一次回補用)。
     API 只給近期；更早的從嘉信網站 History → Export 下載 CSV，放進 data/spending/inbox/ 就會一起匯入
  5. 有新增交易或有錯誤才推 Telegram；沒新帳單就安靜結束

  玉山約每月 16 日、台新約 24 日寄帳單，所以每天跑一次就好 (沒新信只花幾秒)。
  手動跑：node scripts/spending-mail.js          (--no-mail 只處理 inbox 裡已有的 PDF)
*/

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const store = require("../lib/spending-store");
const S = require("../lib/spending");

const INBOX = path.join(store.DIR, "inbox");
const ARCHIVE = path.join(store.DIR, "statements");
const BANK = { esun: "玉山", taishin: "台新", schwab: "嘉信" };
const PORTFOLIO_DIR = process.env.STOCK_PORTFOLIO_DIR || path.join(require("os").homedir(), "stock-portfolio");

function loadEnv() {
  const f = path.join(ROOT, ".env");
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const v = m[2].replace(/^["']|["']$/g, "");
    if (v && !(m[1] in process.env)) process.env[m[1]] = v;
  }
}

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return console.warn("沒有 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID，不推播");
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram: ${j.description}`);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ntd = (n) => "NT$" + Math.round(n).toLocaleString();

async function main() {
  loadEnv();
  require("../lib/keychain").fillEnv(["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY"]);
  const lines = [];

  if (!process.argv.includes("--no-mail")) {
    try {
      const out = execFileSync("/usr/bin/python3", [path.join(__dirname, "fetch_statements.py")],
        { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 120000, env: process.env });
      const r = JSON.parse(out.trim().split("\n").pop());
      console.log(`[spending-mail] Gmail: ${r.checked} 封符合，新下載 ${r.saved.length} 個 PDF`);
    } catch (e) {
      lines.push(`⚠️ Gmail 抓帳單失敗：${esc(String(e.message).slice(0, 200))}`);
    }
  }

  fs.mkdirSync(INBOX, { recursive: true });
  const files = fs.readdirSync(INBOX).filter((f) => f.toLowerCase().endsWith(".pdf")).sort();
  let state = store.load();
  const touched = new Set();

  // 嘉信網站匯出的交易紀錄 CSV
  for (const f of fs.readdirSync(INBOX).filter((f) => f.toLowerCase().endsWith(".csv")).sort()) {
    const file = path.join(INBOX, f);
    try {
      const r = await store.importSchwab(S.schwabCsvItems(fs.readFileSync(file, "utf8")), state);
      state = r.state;
      fs.mkdirSync(path.join(ARCHIVE, "schwab"), { recursive: true });
      fs.renameSync(file, path.join(ARCHIVE, "schwab", f));
      console.log(`[spending-mail] ${f}: 嘉信 ${r.parsed} 筆，新增 ${r.added}`);
      if (r.added) {
        lines.push(`💳 嘉信交易紀錄匯入 ${r.added} 筆`);
        state.txs.forEach((t) => t.source === "schwab" && touched.add(t.month));
      }
    } catch (e) {
      lines.push(`⚠️ ${esc(f)} 匯入失敗：${esc(e.message)}`);
    }
  }
  for (const f of files) {
    const file = path.join(INBOX, f);
    try {
      const r = await store.importPdfFile(file, state);
      state = r.state;
      fs.mkdirSync(path.join(ARCHIVE, r.bank), { recursive: true });
      fs.renameSync(file, path.join(ARCHIVE, r.bank, f));
      console.log(`[spending-mail] ${f}: ${BANK[r.bank]} ${r.parsed} 筆，新增 ${r.added}`);
      if (r.added) {
        lines.push(`💳 ${BANK[r.bank]}帳單匯入 ${r.added} 筆` + (r.llmError ? `（自動分類失敗：${esc(r.llmError)}）` : ""));
        state.txs.forEach((t) => t.source === r.bank && touched.add(t.month));
      }
    } catch (e) {
      // 認不出銀行的 PDF (廣告、其他附件) 移走，不要每天重試
      if (/認不出是哪家銀行/.test(e.message)) {
        fs.mkdirSync(path.join(store.DIR, "skipped"), { recursive: true });
        fs.renameSync(file, path.join(store.DIR, "skipped", f));
        console.log(`[spending-mail] ${f}: 不是帳單，略過`);
      } else if (/打不開/.test(e.message)) {
        // 密碼不對 / 壞檔：移到 failed/ 只通知一次；設好密碼後搬回 inbox 再跑
        fs.mkdirSync(path.join(store.DIR, "failed"), { recursive: true });
        fs.renameSync(file, path.join(store.DIR, "failed", f));
        lines.push(`⚠️ ${esc(f)} 打不開 (密碼？)，已移到 data/spending/failed/`);
      } else {
        // 網路 / 匯率這類暫時性錯誤：留在 inbox 明天再試
        lines.push(`⚠️ ${esc(f)} 匯入失敗：${esc(e.message)}`);
        console.error(`[spending-mail] ${f}:`, e.message);
      }
    }
  }

  // 嘉信金融卡：token 過期 (約 7 天) 時會失敗 → 通知但不擋信用卡帳單
  try {
    const out = execFileSync(path.join(PORTFOLIO_DIR, ".venv", "bin", "python"),
      [path.join(__dirname, "fetch_schwab_cash.py"), process.env.SCHWAB_CASH_DAYS || "60"],
      { cwd: PORTFOLIO_DIR, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 });
    const r = await store.importSchwab(JSON.parse(out), state);
    state = r.state;
    console.log(`[spending-mail] 嘉信金融卡 ${r.parsed} 筆，新增 ${r.added}`);
    if (r.added) {
      lines.push(`💳 嘉信金融卡匯入 ${r.added} 筆` + (r.llmError ? `（自動分類失敗：${esc(r.llmError)}）` : ""));
      state.txs.forEach((t) => t.source === "schwab" && touched.add(t.month));
    }
  } catch (e) {
    lines.push(`⚠️ 嘉信金融卡抓取失敗 (token 過期的話跑 schwab_auth.py)：${esc(String(e.message).split("\n")[0].slice(0, 150))}`);
  }

  if (!lines.length) return console.log("[spending-mail] 沒有新帳單");
  const v = store.view(state);
  const recent = v.months.filter((m) => touched.has(m)).slice(0, 2);
  for (const m of recent) {
    const s = v.summaries[m];
    const top = s.byCategory.slice(0, 3).map((c) => `${c.category} ${ntd(c.amount)}`).join("、");
    const unc = s.byCategory.find((c) => c.category === "未分類");
    lines.push(`${m}：支出 ${ntd(s.total)}（${top}）` + (unc ? `，未分類 ${unc.count} 筆` : ""));
  }
  lines.push("→ 儀表板「💳 支出」頁檢查分類");
  await sendTelegram(lines.join("\n"));
}

main().catch((e) => {
  console.error("[spending-mail]", e);
  process.exit(1);
});
