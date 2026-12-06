"""
嘉信 (Charles Schwab) 證券帳戶的現金進出 → stdout JSON，給 scripts/spending-mail.js 匯入支出頁。
================================================================================
用 stock-portfolio 那邊的 schwab-py 與 token (schwab_token.json、鑰匙圈 SCHWAB_APP_KEY / SECRET)，
所以要用那邊的 venv 跑、cwd 設在 stock-portfolio：
    ~/stock-portfolio/.venv/bin/python scripts/fetch_schwab_cash.py [天數，預設 60]
只輸出 CASH_DISBURSEMENT (金融卡刷卡 / ATM) 跟 JOURNAL (含 ATM 手續費退還)，篩選在 lib/spending.js
schwabRows。帳號不輸出。Schwab API 一次最多查一年。
"""
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.getcwd())
import keychain  # noqa: E402  (stock-portfolio/keychain.py)
import schwab  # noqa: E402

days = min(int(sys.argv[1]) if len(sys.argv) > 1 else 60, 365)
token = os.getenv("SCHWAB_TOKEN_PATH", "schwab_token.json")
client = schwab.auth.client_from_token_file(
    token, keychain.get_secret("SCHWAB_APP_KEY"), keychain.get_secret("SCHWAB_APP_SECRET")
)
end = dt.datetime.now(dt.timezone.utc)
start = end - dt.timedelta(days=days)
T = schwab.client.Client.Transactions.TransactionType
out = []
for acct in client.get_account_numbers().json():
    r = client.get_transactions(
        acct["hashValue"], start_date=start, end_date=end,
        transaction_types=[T.CASH_DISBURSEMENT, T.JOURNAL],
    )
    r.raise_for_status()
    for t in r.json():
        out.append({k: t.get(k) for k in ("activityId", "type", "tradeDate", "time", "description", "netAmount")})
print(json.dumps(out, ensure_ascii=False))
