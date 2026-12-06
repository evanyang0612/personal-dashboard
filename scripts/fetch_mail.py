#!/usr/bin/env python3
"""
讀個人 Gmail 收件匣的新信 → stdout JSON (給 scripts/mail-watch.js 分級、通知)
==========================================================================
只用 Python 標準庫，用 /usr/bin/python3 跑。帳密同 fetch_statements.py (鑰匙圈 GMAIL_USER /
GMAIL_APP_PASSWORD)。**只讀**：readonly 選資料夾 + BODY.PEEK，不會把信標成已讀、不刪、不回。

stdin：{"seen": [已處理的 Gmail message id...], "days": 2}
stdout：{"mails": [{id, thrid, from, fromAddr, subject, date(ms), labels, replied, text}], "checked": n}
  replied = 同一串對話裡有你寄出的信，或你近 60 天寄過信給這個寄件人 (你在等對方回)
範圍：收件匣、近 N 天、不含「促銷」分頁 (LinkedIn 私訊常在「社交」，所以社交要留著)。
"""

import email
import imaplib
import json
import re
import subprocess
import sys
from email.header import decode_header
from email.utils import parseaddr, parsedate_to_datetime
from html import unescape


def secret(name):
    try:
        out = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", "stock-dashboard", "-a", name, "-w"],
                             capture_output=True, text=True, timeout=10)
        return out.stdout.rstrip("\n") or None
    except Exception:
        return None


def all_mail_box(M):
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
        if isinstance(part, bytes):
            try:
                out.append(part.decode(enc or "utf-8", "replace"))
            except LookupError:
                out.append(part.decode("utf-8", "replace"))
        else:
            out.append(part)
    return "".join(out).strip()


def body_text(msg, limit=2000):
    plain, html = None, None
    for part in msg.walk():
        if part.get_content_maintype() == "multipart" or part.get_filename():
            continue
        ctype = part.get_content_type()
        if ctype not in ("text/plain", "text/html"):
            continue
        try:
            payload = part.get_payload(decode=True) or b""
            text = payload.decode(part.get_content_charset() or "utf-8", "replace")
        except (LookupError, AssertionError):
            continue
        if ctype == "text/plain" and plain is None:
            plain = text
        elif ctype == "text/html" and html is None:
            html = text
    if plain is None and html is not None:
        html = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
        plain = unescape(re.sub(r"<[^>]+>", " ", html))
    return re.sub(r"\s+", " ", plain or "").strip()[:limit]


def you_wrote(M, thrid, addr):
    """你有沒有在等這封信：同一串對話裡有你寄的，或你近 60 天寄過信給對方
    (例：寫信問 Schwab Trader API，對方用新主旨回信 → 不同串，但你寄過給他)。"""
    typ, d = M.uid("SEARCH", "X-GM-THRID", thrid, "X-GM-RAW", '"in:sent"')
    if typ == "OK" and d and d[0].strip():
        return True
    if not re.fullmatch(r"[\w.+\-]+@[\w.\-]+", addr or "") or "noreply" in addr.lower() or "no-reply" in addr.lower():
        return False
    typ, d = M.uid("SEARCH", "X-GM-RAW", f'"in:sent to:{addr} newer_than:60d"')
    return bool(typ == "OK" and d and d[0].strip())


def main():
    req = json.loads(sys.stdin.read() or "{}")
    seen = set(req.get("seen", []))
    days = int(req.get("days", 2))
    user, pw = secret("GMAIL_USER"), secret("GMAIL_APP_PASSWORD")
    if not user or not pw:
        print(json.dumps({"error": "缺 GMAIL_USER / GMAIL_APP_PASSWORD (鑰匙圈 stock-dashboard)"}))
        return 2

    M = imaplib.IMAP4_SSL("imap.gmail.com", timeout=30)
    M.login(user, pw.replace(" ", ""))
    M.select(f'"{all_mail_box(M)}"', readonly=True)
    M.literal = f"in:inbox newer_than:{days}d -category:promotions".encode("utf-8")
    typ, data = M.uid("SEARCH", "CHARSET", "UTF-8", "X-GM-RAW")
    uids = data[0].split() if typ == "OK" and data and data[0] else []

    mails = []
    for uid in uids:
        typ, meta = M.uid("FETCH", uid, "(X-GM-MSGID)")
        msgid = re.search(rb"X-GM-MSGID (\d+)", meta[0]).group(1).decode()
        if msgid in seen:
            continue
        typ, d = M.uid("FETCH", uid, "(X-GM-THRID X-GM-LABELS BODY.PEEK[])")
        head = d[0][0].decode("utf-8", "replace")
        thrid = re.search(r"X-GM-THRID (\d+)", head).group(1)
        labels = re.search(r"X-GM-LABELS \((.*?)\)", head)
        msg = email.message_from_bytes(d[0][1])
        name, addr = parseaddr(header_text(msg.get("From")))
        if addr.lower() == user.lower():  # 自己寄的不用通知
            mails.append({"id": msgid, "self": True})
            continue
        replied = you_wrote(M, thrid, addr)
        try:
            date = int(parsedate_to_datetime(msg.get("Date")).timestamp() * 1000)
        except Exception:
            date = None
        mails.append({
            "id": msgid, "thrid": thrid, "from": name or addr, "fromAddr": addr,
            "subject": header_text(msg.get("Subject")), "date": date,
            "labels": labels.group(1) if labels else "", "replied": replied, "text": body_text(msg),
        })
    M.logout()
    print(json.dumps({"mails": mails, "checked": len(uids)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
