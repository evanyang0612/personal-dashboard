/*
  本機伺服器的防護 (server.js 用)
  ==============================
  allowedHost   只接受 Host 是 localhost / 127.0.0.1 / [::1] 加本伺服器的 port。
                擋 DNS rebinding：惡意網站把自己的網域指到 127.0.0.1，瀏覽器會當成同源，
                就能讀面板的 GET API (持股、郵件摘要、行事曆…)。
  resolveStatic 把網址路徑對到 public/ 底下的檔案；解碼後跑出 public/ (../) 就回 null。
  另外 server.js 不再送 Access-Control-Allow-Origin: *：面板是同源呼叫，背景程式是 Node 直接連，
  都不需要跨網域；有那個標頭任何網站都能讀資料。
*/
const path = require("path");

function allowedHost(host, port) {
  const m = String(host || "").toLowerCase().match(/^(localhost|127\.0\.0\.1|\[::1\]):(\d+)$/);
  return !!m && Number(m[2]) === Number(port);
}

function resolveStatic(publicDir, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p === "/" || p === "") p = "/index.html";
  const root = path.resolve(publicDir);
  const file = path.resolve(root, "." + p);
  return file.startsWith(root + path.sep) ? file : null;
}

module.exports = { allowedHost, resolveStatic };
