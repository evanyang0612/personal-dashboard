function NetWorthChart({ rows }) {
  const data = (rows || []).filter((r) => Number.isFinite(r.total_assets_usd));
  if (!data.length) {
    return (
      <div style={{ marginTop: 14, color: "#64748b", fontSize: 12 }}>
        Net worth history will start after the next broker refresh.
      </div>
    );
  }

  const w = 720;
  const h = 180;
  const pad = { top: 16, right: 18, bottom: 24, left: 56 };
  const values = data.map((r) => r.total_assets_usd);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min *= 0.995;
    max *= 1.005;
  }
  const x = (i) =>
    data.length === 1
      ? (pad.left + w - pad.right) / 2
      : pad.left + (i / (data.length - 1)) * (w - pad.left - pad.right);
  const y = (v) =>
    pad.top + ((max - v) / (max - min)) * (h - pad.top - pad.bottom);
  const line = data.map((r, i) => `${i === 0 ? "M" : "L"} ${x(i)} ${y(r.total_assets_usd)}`).join(" ");
  const area =
    line +
    ` L ${x(data.length - 1)} ${h - pad.bottom} L ${x(0)} ${h - pad.bottom} Z`;
  const first = data[0];
  const last = data[data.length - 1];
  const change = last.total_assets_usd - first.total_assets_usd;
  const changePct = first.total_assets_usd ? change / first.total_assets_usd : null;
  const rangeLabel =
    first.date === last.date ? first.date : `${first.date} → ${last.date}`;
  const yTicks = [max, (max + min) / 2, min];

  return (
    <div style={{ marginTop: 18 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <div>
          <p
            style={{
              margin: 0,
              fontSize: 10,
              color: "#64748b",
              textTransform: "uppercase",
              letterSpacing: 1,
              fontWeight: 700,
            }}
          >
            Net Worth History
          </p>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "#94a3b8" }}>
            {rangeLabel} · {data.length} point{data.length === 1 ? "" : "s"}
          </p>
        </div>
        <div style={{ textAlign: "right" }}>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              fontWeight: 700,
              ...mono,
              color: change >= 0 ? "#4ade80" : "#f87171",
            }}
          >
            {change >= 0 ? "+" : ""}
            {fmtUSD(change)}
          </p>
          <p style={{ margin: "3px 0 0", fontSize: 11, color: "#64748b", ...mono }}>
            {changePct != null ? fmtPct(changePct) : "—"}
          </p>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        height="180"
        preserveAspectRatio="none"
        role="img"
        aria-label="Total assets history chart"
        style={{
          display: "block",
          borderRadius: 6,
          background: "#020617",
          border: "1px solid #1e293b",
        }}
      >
        <defs>
          <linearGradient id="netWorthArea" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {yTicks.map((tick, i) => (
          <g key={i}>
            <line
              x1={pad.left}
              x2={w - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="#1e293b"
              strokeWidth="1"
            />
            <text x={pad.left - 8} y={y(tick) + 4} textAnchor="end" fill="#64748b" fontSize="10">
              {fmtUSD(tick)}
            </text>
          </g>
        ))}
        <path d={area} fill="url(#netWorthArea)" />
        <path d={line} fill="none" stroke="#38bdf8" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {data.map((r, i) => (
          <circle key={r.date} cx={x(i)} cy={y(r.total_assets_usd)} r="3.5" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
        ))}
        <text x={pad.left} y={h - 7} fill="#64748b" fontSize="10">
          {first.date}
        </text>
        <text x={w - pad.right} y={h - 7} textAnchor="end" fill="#64748b" fontSize="10">
          {last.date}
        </text>
      </svg>
    </div>
  );
}

