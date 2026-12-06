// On page open, ask the server to refresh holdings from the brokers in the
// background. The page shows the last snapshot immediately; if the refresh
// finds an actual change (a trade), it reloads once to show it. Price-only
// moves don't trigger a reload (server compares trade-driven fields only).
(function () {
  function banner(text) {
    var el = document.getElementById("__refreshBanner");
    if (!el) {
      el = document.createElement("div");
      el.id = "__refreshBanner";
      el.style.cssText =
        "position:fixed;top:10px;right:10px;z-index:99999;background:#1e293b;" +
        "color:#e2e8f0;padding:6px 12px;border-radius:8px;font:600 13px 'DM Sans',sans-serif;" +
        "box-shadow:0 2px 10px rgba(0,0,0,.45);opacity:.96";
      document.body.appendChild(el);
    }
    el.textContent = text;
    return el;
  }
  function drop() {
    var el = document.getElementById("__refreshBanner");
    if (el) el.remove();
  }

  var el = banner("🔄 更新持倉中…");
  fetch("/api/refresh")
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d.status === "done" && d.changed) {
        banner("✅ 持倉已更新，重新載入…");
        setTimeout(function () { location.reload(); }, 700);
      } else if (d.status === "error") {
        banner("⚠️ 持倉更新失敗，顯示上次資料");
        setTimeout(drop, 4000);
      } else {
        // skipped / running / done-with-no-change → nothing to do
        drop();
      }
    })
    .catch(function () { drop(); });
})();
