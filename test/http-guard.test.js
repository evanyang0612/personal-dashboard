/*
  lib/http-guard.js — 本機伺服器的防護：只接受 localhost 的 Host (擋 DNS rebinding)、靜態檔不能跑出 public/
*/
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const G = require("../lib/http-guard");

test("allowedHost：localhost / 127.0.0.1 / [::1] 加正確的 port 才放行", () => {
  for (const h of ["localhost:3456", "127.0.0.1:3456", "[::1]:3456", "LOCALHOST:3456"]) assert.ok(G.allowedHost(h, 3456), h);
  for (const h of ["evil.example.com:3456", "localhost.evil.com:3456", "127.0.0.1:9999", "", undefined, "localhost"]) {
    assert.ok(!G.allowedHost(h, 3456), String(h));
  }
});

test("resolveStatic：/ → index.html；一般檔案在 public 裡；../ 跑出去 → null", () => {
  const pub = "/srv/app/public";
  assert.strictEqual(G.resolveStatic(pub, "/"), path.join(pub, "index.html"));
  assert.strictEqual(G.resolveStatic(pub, "/icons/github.com.png"), path.join(pub, "icons/github.com.png"));
  assert.strictEqual(G.resolveStatic(pub, "/data/news.json"), path.join(pub, "data/news.json"));
  for (const bad of ["/../server.js", "/../../.ssh/id_rsa", "/icons/../../server.js", "/%2e%2e/server.js", "/..%2fserver.js"]) {
    assert.strictEqual(G.resolveStatic(pub, bad), null, bad);
  }
  assert.strictEqual(G.resolveStatic(pub, "/%E4%B8%AD.png"), path.join(pub, "中.png")); // 正常的編碼檔名可以
  assert.strictEqual(G.resolveStatic(pub, "/%ZZ"), null); // 壞掉的編碼
});
