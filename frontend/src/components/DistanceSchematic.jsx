import React from "react";

export function DistanceSchematic({
  destination,
  alternatives = [],
  careNodes = [],
  cell = "tf346",
  title,
  note,
  stacked = false,
}) {
  const destKm = typeof destination?.distanceKm === "number" ? destination.distanceKm : null;
  const maxKm = Math.max(
    2,
    destKm || 1.2,
    ...alternatives.map((a) => (typeof a.distanceKm === "number" ? a.distanceKm : 1)),
    ...careNodes.map((c) => (typeof c.distanceKm === "number" ? c.distanceKm : 1))
  );

  const cx = 140;
  const cy = 78;
  const maxR = 60;
  const rad = (km) => Math.min(maxR, Math.max(18, (km / maxKm) * maxR));

  const place = (km, angleDeg) => {
    const r = rad(km);
    const a = (angleDeg * Math.PI) / 180;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  };

  const destPt = destination ? place(destKm ?? 1.2, -32) : null;
  const altAngles = [148, 28, -142, 92];
  const careAngles = [-92, 62, 178, -8];

  return (
    <div className={`schematic-card${stacked ? " schematic-card-stacked" : ""}`}>
      <svg
        width="100%"
        height="156"
        viewBox="0 0 280 156"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={destination ? `Local radar distance from area ${cell} to ${destination.name}` : `Coarse area cell ${cell}`}
      >
        <rect x="2" y="2" width="276" height="152" rx="6" fill="var(--surface)" stroke="var(--border)" />

        {/* Concentric distance rings */}
        <circle cx={cx} cy={cy} r="60" fill="none" stroke="var(--border)" strokeWidth="1" />
        <circle cx={cx} cy={cy} r="40" fill="none" stroke="var(--border)" strokeWidth="0.9" strokeDasharray="2 3" />
        <circle cx={cx} cy={cy} r="22" fill="var(--accent-soft, rgba(13,102,115,0.08))" stroke="var(--chart)" strokeWidth="1.2" strokeDasharray="3 3" />

        {/* Crosshair */}
        <line x1={cx - 66} y1={cy} x2={cx + 66} y2={cy} stroke="var(--border)" strokeWidth="0.7" />
        <line x1={cx} y1={cy - 66} x2={cx} y2={cy + 66} stroke="var(--border)" strokeWidth="0.7" />

        {/* Compass + Range labels */}
        <text x={cx} y="13" textAnchor="middle" fontSize="8" fontWeight="700" fill="var(--ink-muted)">N</text>
        <text x={cx + 62} y={cy - 4} fontSize="8" fill="var(--ink-muted)">{`${maxKm.toFixed(1)} km`}</text>
        <text x={cx} y="148" textAnchor="middle" fontSize="9.5" fill="var(--ink-muted)">
          {`Local vault zone · ${cell} (~5 km cell, no map tiles sent)`}
        </text>

        {/* Care nodes (squares) */}
        {careNodes.slice(0, 3).map((c, idx) => {
          const p = place(typeof c.distanceKm === "number" ? c.distanceKm : maxKm * 0.65, careAngles[idx % careAngles.length]);
          return (
            <g key={c.id || idx}>
              <rect x={p.x - 4} y={p.y - 4} width="8" height="8" rx="1.5" fill="var(--ok, #1b7f5a)" />
            </g>
          );
        })}

        {/* Backup / alternative shelters */}
        {alternatives.slice(0, 3).map((alt, idx) => {
          const p = place(typeof alt.distanceKm === "number" ? alt.distanceKm : maxKm * 0.7, altAngles[idx % altAngles.length]);
          return <circle key={alt.id || idx} cx={p.x} cy={p.y} r="4.5" fill="var(--chart)" opacity="0.85" />;
        })}

        {/* Primary shelter vector */}
        {destPt && (
          <>
            <line
              className="schematic-path"
              x1={cx}
              y1={cy}
              x2={destPt.x}
              y2={destPt.y}
              stroke="var(--accent)"
              strokeWidth="2.4"
              strokeDasharray="4 3"
            />
            <polygon
              points={`${destPt.x},${destPt.y - 8} ${destPt.x + 7.5},${destPt.y + 5} ${destPt.x - 7.5},${destPt.y + 5}`}
              fill="var(--accent)"
            />
            <text
              x={Math.min(242, Math.max(40, destPt.x + 12))}
              y={Math.max(22, destPt.y - 10)}
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fill="var(--ink)"
            >
              {destKm !== null ? `${destKm.toFixed(1)} km` : "Shelter"}
            </text>
          </>
        )}

        {/* Local household origin */}
        <circle cx={cx} cy={cy} r="5.5" fill="var(--ink)" />
        <circle cx={cx} cy={cy} r="2" fill="var(--surface)" />
      </svg>

      <div>
        <h3>{title}</h3>
        <p className="muted" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
          {note}
        </p>
        <div className="schematic-legend">
          <span><i className="leg-dot leg-home" /> You (local)</span>
          <span><i className="leg-dot leg-primary" /> Best shelter</span>
          <span><i className="leg-dot leg-alt" /> Backup</span>
          {careNodes.length > 0 && <span><i className="leg-dot leg-care" /> Care node</span>}
        </div>
        {destination && (
          <p className="tabular" style={{ fontWeight: 700, marginTop: "8px", fontSize: "0.95rem" }}>
            {destination.name}
            {destKm !== null ? ` · ${destKm.toFixed(1)} km straight line` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
