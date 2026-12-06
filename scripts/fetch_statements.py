#!/usr/bin/env python3
"""
從 Gmail 下載信用卡電子帳單 PDF → data/spending/inbox/
=====================================================
只用 Python 標準庫 (imaplib / email)，用 /usr/bin/python3 跑，不依賴 venv。
由 scripts/spending-mail.js 呼叫；它接著解析 inbox 裡的 PDF 並匯入支出頁。

  帳號：鑰匙圈 stock-dashboard / GMAIL_USER
  密碼：鑰匙圈 stock-dashboard / GMAIL_APP_PASSWORD (Google「應用程式密碼」，只能收信)
  建立：security add-generic-password -U -s stock-dashboard -a GMAIL_APP_PASSWORD -T /usr/bin/security -w

搜尋「所有郵件」(封存過的也找得到)，Gmail 語法見 QUERY。已下載過的信記在
data/spending/mail-state.json (Gmail message id)，不會重抓。
stdout 印出一行 JSON：{"saved": [檔案路徑...], "checked": 信件數}
"""

import email
import imaplib
import json
import os
import re
import subprocess
import sys
from email.header import decode_header

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.environ.get("SPENDING_DIR") or os.path.join(ROOT, "data", "spending")
INBOX = os.path.join(DIR, "inbox")
STATE = os.path.join(DIR, "mail-state.json")
DAYS = int(os.environ.get("SPENDING_MAIL_DAYS", "120"))
QUERY = ("has:attachment filename:pdf "
         "{from:taishinbank from:esunbank subject:信用卡電子帳單 subject:信用卡帳單} "
         "-subject:綜合對帳單 "
         f"newer_than:{DAYS}d")


def secret(name):
    try:
        out = subprocess.run(
            ["/usr/bin/security", "find-generic-password", "-s", "stock-dashboard", "-a", name, "-w"],
            capture_output=True, text=True, timeout=10)
        return out.stdout.rstrip("\n") or None
    except Exception:
        return None


def all_mail_box(M):
    """「所有郵件」的資料夾名稱會隨語系變 → 用 \\All 旗標找。"""
    typ, boxes = M.list()
    for raw in boxes or []:
        line = raw.decode("utf-8", "replace")
        if "\\All" in line:
            m = re.search(r'"([^"]+)"\s*$', line) or re.search(r"(\S+)\s*$", line)
            return m.group(1)
    return "INBOX"


def header_text(v):
    out = []
    for part, enc in decode_header(v or ""):
        out.append(part.decode(enc or "utf-8", "replace") if isinstance(part, bytes) else part)
    return "".join(out)


def main():
    user, pw = secret("GMAIL_USER") or os.environ.get("GMAIL_USER"), secret("GMAIL_APP_PASSWORD")
    if not user or not pw:
        print("缺 GMAIL_USER / GMAIL_APP_PASSWORD (鑰匙圈 stock-dashboard)", file=sys.stderr)
        return 2
    os.makedirs(INBOX, exist_ok=True)
    try:
        with open(STATE, encoding="utf-8") as f:
            state = json.load(f)
    except FileNotFoundError:
        state = {"seen": []}
    seen = set(state.get("seen", []))

    M = imaplib.IMAP4_SSL("imap.gmail.com")
    M.login(user, pw.replace(" ", ""))
    M.select(f'"{all_mail_box(M)}"', readonly=True)
    M.literal = QUERY.encode("utf-8")
    typ, data = M.uid("SEARCH", "CHARSET", "UTF-8", "X-GM-RAW")
    uids = data[0].split() if typ == "OK" and data and data[0] else []

    saved = []
    for uid in uids:
        typ, meta = M.uid("FETCH", uid, "(X-GM-MSGID)")
        msgid = re.search(rb"X-GM-MSGID (\d+)", meta[0]).group(1).decode()
        if msgid in seen:
            continue
        typ, msg_data = M.uid("FETCH", uid, "(RFC822)")
        msg = email.message_from_bytes(msg_data[0][1])
        n = 0
        for part in msg.walk():
            name = header_text(part.get_filename())
            if not name.lower().endswith(".pdf"):
                continue
            payload = part.get_payload(decode=True)
            if not payload:
                continue
            safe = re.sub(r"[^\w.\-]", "_", name)
            path = os.path.join(INBOX, f"{msgid}-{safe}")
            with open(path, "wb") as f:
                f.write(payload)
            saved.append(path)
            n += 1
        seen.add(msgid)
        print(f"[mail] {header_text(msg.get('Subject'))[:60]} → {n} PDF", file=sys.stderr)
    M.logout()

    state["seen"] = sorted(seen)
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=1)
    os.replace(tmp, STATE)
    print(json.dumps({"saved": saved, "checked": len(uids)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
