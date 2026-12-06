// ═══════════════════════════════════════
// HOLDINGS & CASH — 由 /portfolio.holdings.js 填入 (server.js 讀 public/data/portfolio.json)
// ═══════════════════════════════════════
// 以前這裡寫死手動輸入的持股當 fallback；券商 API 抓取失敗時，已經賣掉的股票會冒出來。
// 三家券商都接上 API 後改成空的：抓取失敗由 stock-portfolio/main.py 沿用上一次成功的資料，
// 並在 FEED_ALERTS 標示，dashboard 會顯示警告。

var PORTFOLIO = { US: [], JPN: [], TW: [], KOR: [] };

var CASH = {};

// 券商資料狀態警告 ([{ broker, status: "stale" | "missing", lastOk, error }])，由 /portfolio.holdings.js 覆寫
var FEED_ALERTS = [];

// ═══════════════════════════════════════
// BROKER-REPORTED PERFORMANCE / TRANSACTION LEDGER (optional, hand-entered)
// ═══════════════════════════════════════
// e.g. BROKER_PERFORMANCE = { Schwab: { ytd: { return, endingValue, ... }, since: { from, annualizedReturn } } }
var BROKER_PERFORMANCE = {};
// e.g. TRANSACTIONS = { Schwab: [{ date: "2026-01-02", type: "Buy", symbol: "AAPL", amount: -1000 }] }
var TRANSACTIONS = {};

// ═══════════════════════════════════════
// WATCHLIST — initial seed only; the live list is public/data/watchlist.json (edit it on the dashboard)
// ═══════════════════════════════════════
var WATCHLIST = [
  {
    "ticker": "AMD",
    "yahoo": "AMD",
    "name": "Advanced Micro Devices",
    "group": "Semis",
    "notes": ""
  },
  {
    "ticker": "GOOGL",
    "yahoo": "GOOGL",
    "name": "Alphabet",
    "group": "Software",
    "notes": ""
  },
  {
    "ticker": "8035",
    "yahoo": "8035.T",
    "name": "東京エレクトロン Tokyo Electron",
    "group": "Semi Equipment",
    "notes": ""
  },
  {
    "ticker": "2454",
    "yahoo": "2454.TW",
    "name": "聯發科 MediaTek",
    "group": "Semis",
    "notes": ""
  }
];

var META = {
  US: {
    flag: "🇺🇸",
    label: "United States",
    cur: "USD",
    color: "#3b82f6",
    bg: "#1e3a5f",
    benchmark: "^GSPC",
    benchmarkName: "S&P 500",
  },
  JPN: {
    flag: "🇯🇵",
    label: "Japan",
    cur: "JPY",
    color: "#ef4444",
    bg: "#5c1a1a",
    benchmark: "^N225",
    benchmarkName: "Nikkei 225",
  },
  TW: {
    flag: "🇹🇼",
    label: "Taiwan",
    cur: "TWD",
    color: "#22c55e",
    bg: "#1a3d2a",
    benchmark: "^TWII",
    benchmarkName: "TAIEX",
  },
  KOR: {
    flag: "🇰🇷",
    label: "Korea",
    cur: "KRW",
    color: "#3b82f6",
    bg: "#1a2a4a",
    benchmark: "^KS11",
    benchmarkName: "KOSPI",
  },
};
