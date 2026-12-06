// ── 🌤️ 天氣 (資料 /api/weather：Open-Meteo，位置看 Mac 系統時區) ──
// 下雨時段 → 一句話 (依介面語言)。server 給 start / end (當地 "YYYY-MM-DDTHH:00")、maxPop、mm、gaps
function rainLine(w, today) {
  const mm = w.mm >= 1 ? Math.round(w.mm) : w.mm;
  const sd = w.start.slice(0, 10);
  const v = { d: dayName(sd, today), t: w.start.slice(11, 16), p: w.maxPop, mm };
  if (!w.end) return t("{d} {t} 開始下雨，預報範圍內還沒停，最高 {p}%，約 {mm} mm", v);
  const ed = w.end.slice(0, 10);
  v.e = (ed === sd ? "" : dayName(ed, today) + " ") + w.end.slice(11, 16);
  return w.gaps ? t("{d} {t} 開始下雨 → {e} 放晴（中間偶爾停），最高 {p}%，約 {mm} mm", v)
    : t("{d} {t} 開始下雨 → {e} 放晴，最高 {p}%，約 {mm} mm", v);
}
function WeatherView() {
  const wx = useJson("/api/weather", 30 * 60 * 1000);
  const box = { background: "#111827", border: "1px solid #1e293b", borderRadius: 12, padding: "14px 20px", marginBottom: 14 };
  const sub = { fontSize: 11, color: "#64748b" };
  const mono = { fontFamily: "'JetBrains Mono', monospace" };
  const title = { fontSize: 13, fontWeight: 700, color: "#cbd5e1", marginBottom: 8 };
  if (!wx) return <div style={sub}>{t("載入中…")}</div>;
  if (wx.status !== "ok") return <div style={{ ...box, color: "#fca5a5", fontSize: 13 }}>{t("抓不到天氣：")}{wx.error}</div>;
  const wet = (h) => h.mm >= 0.1 || (h.pop >= wx.rainPct && h.code >= 51);
  const dayLabel = (iso) => dayName(iso, wx.today);
  const d0 = wx.days[0];

  return (
    <div style={{ marginBottom: 20 }}>
      {/* 現在 */}
      <div style={box}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <span style={{ fontSize: 44 }}>{wx.current.icon}</span>
          <div>
            <div style={{ fontSize: 13, color: "#94a3b8" }}>{t(wx.location.name)}{wx.location.auto ? t("（📍 依 Mac 時區自動偵測）") : ""} · {t("現在")}</div>
            <div style={{ fontSize: 34, fontWeight: 700, color: "#f1f5f9", ...mono }}>{wx.current.temp}°<span style={{ fontSize: 15, color: "#94a3b8", marginLeft: 10 }}>{t(wx.current.text)} · {t("體感 {n}°", { n: wx.current.feels })}</span></div>
          </div>
          <div style={{ marginLeft: "auto", fontSize: 13, color: "#cbd5e1", lineHeight: 1.8, textAlign: "right" }}>
            {t("今天 {lo}–{hi}°C · 降雨 {pop}%", { lo: d0.min, hi: d0.max, pop: d0.pop ?? "—" })}{d0.mm ? ` · ${d0.mm} mm` : ""}<br />
            🌅 {d0.sunrise} · 🌇 {d0.sunset}{d0.uv != null ? ` · ${t("紫外線")} ${d0.uv}` : ""}{d0.wind != null ? ` · ${t("風")} ${d0.wind} km/h` : ""}
          </div>
        </div>
      </div>

      {/* 下雨時段 */}
      <div style={box}>
        <div style={title}>{t("☂️ 什麼時候下雨（未來 7 天）")}</div>
        {!wx.rain.length && <div style={{ fontSize: 13, color: "#4ade80" }}>{t("未來 7 天都沒有雨 ☀️")}</div>}
        {wx.rain.map((w, i) => (
          <div key={i} style={{ fontSize: 13, color: "#e2e8f0", lineHeight: 1.9 }}>{w.icon} {rainLine(w, wx.today)}</div>
        ))}
        <div style={{ ...sub, marginTop: 4 }}>{t("「有雨」= 預報雨量 ≥ 0.1 mm，或降雨機率 ≥ {p}% 而且預報是降水天氣", { p: wx.rainPct })}</div>
      </div>

      {/* 逐小時 */}
      <div style={box}>
        <div style={title}>{t("🕐 逐小時（48 小時）")}</div>
        <div style={{ display: "flex", overflowX: "auto", gap: 2, paddingBottom: 6 }}>
          {wx.hours.map((h, i) => {
            const hh = h.time.slice(11, 13);
            const newDay = i === 0 || hh === "00";
            return (
              <div key={h.time} style={{ minWidth: 46, textAlign: "center", padding: "4px 2px", borderRadius: 6,
                background: wet(h) ? "#1e3a5f" : "transparent", borderLeft: newDay && i ? "1px solid #334155" : "none" }}>
                <div style={{ fontSize: 10, color: "#64748b", height: 13 }}>{newDay ? dayLabel(h.time.slice(0, 10)) : ""}</div>
                <div style={{ fontSize: 11, color: "#94a3b8", ...mono }}>{i === 0 ? t("現在") : LANG === "zh" ? `${hh}時` : `${hh}:00`}</div>
                <div style={{ fontSize: 18 }}>{h.icon}</div>
                <div style={{ fontSize: 13, color: "#f1f5f9", ...mono }}>{h.temp}°</div>
                <div style={{ height: 30, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                  <div style={{ width: 10, height: Math.max(2, (h.pop || 0) * 0.3), background: (h.pop || 0) >= wx.rainPct ? "#60a5fa" : "#334155", borderRadius: 2 }} />
                </div>
                <div style={{ fontSize: 10, color: (h.pop || 0) >= wx.rainPct ? "#60a5fa" : "#64748b", ...mono }}>{h.pop ?? "—"}%</div>
                <div style={{ fontSize: 10, color: "#60a5fa", ...mono, height: 13 }}>{h.mm >= 0.1 ? `${h.mm}mm` : ""}</div>
                <div style={{ fontSize: 10, color: "#64748b", ...mono }}>{h.wind}</div>
              </div>
            );
          })}
        </div>
        <div style={sub}>{t("藍底 = 有雨 · 長條 = 降雨機率 · 最下面 = 風速 km/h · 可以左右捲動")}</div>
      </div>

      {/* 7 天 */}
      <div style={box}>
        <div style={title}>{t("📅 7 天")}</div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ color: "#64748b", fontSize: 11, textAlign: "left" }}>
              <th style={{ padding: 4 }}>{t("日期")}</th><th>{t("天氣")}</th><th>{t("溫度")}</th><th>{t("降雨")}</th><th>{t("雨量")}</th><th>{t("風")}</th><th>{t("紫外線")}</th><th>{t("日出 / 日落")}</th>
            </tr>
          </thead>
          <tbody>
            {wx.days.map((d) => (
              <tr key={d.date} style={{ borderTop: "1px solid #1e293b", color: "#e2e8f0" }}>
                <td style={{ padding: "6px 4px", color: d.date === wx.today ? "#fbbf24" : "#cbd5e1" }}>{dayLabel(d.date)}</td>
                <td>{d.icon} {t(d.text)}</td>
                <td style={mono}>{d.min}–{d.max}°</td>
                <td style={{ ...mono, color: d.pop >= wx.rainPct ? "#60a5fa" : "#94a3b8" }}>{d.pop ?? "—"}%</td>
                <td style={{ ...mono, color: "#94a3b8" }}>{d.mm ? `${d.mm} mm` : "—"}</td>
                <td style={{ ...mono, color: "#94a3b8" }}>{d.wind ?? "—"}</td>
                <td style={{ ...mono, color: d.uv >= 6 ? "#f97316" : "#94a3b8" }}>{d.uv ?? "—"}</td>
                <td style={{ ...mono, color: "#94a3b8" }}>{d.sunrise} / {d.sunset}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={sub}>{t("資料：Open-Meteo（每 30 分鐘更新）· 位置看 Mac 系統時區，VPN 不影響")}</div>
    </div>
  );
}

