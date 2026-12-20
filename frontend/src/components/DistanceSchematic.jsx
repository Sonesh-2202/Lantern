import React from "react";

export function DistanceSchematic({ destination, alternatives = [], cell = "tf346", title, note, stacked = false }) {
  const destKm = typeof destination?.distanceKm === "number" ? destination.distanceKm : null;
  const maxKm = Math.max(
    2,
    destKm || 1,
    ...alternatives.map((a) => (typeof a.distanceKm === "number" ? a.distanceKm : 1))
  );
  const scale = (km) => Math.min(180, Math.max(48, (km / maxKm) * 180));
  const destX = 72 + scale(destKm ?? 1.2);

  return (
    <div className={`schematic-card${stacked ? " schematic-card-stacked" : ""}`}>
      <svg
        width="100%"
        height="116"
        viewBox="0 0 280 112"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={destination ? `Schematic distance from area ${cell} to ${destination.name}` : `Coarse area cell ${cell}`}
      >
        <rect x="2" y="2" width="276" height="108" rx="4" fill="var(--surface)" stroke="var(--border)" />
        <circle cx="72" cy="60" r="32" fill="none" stroke="var(--chart)" strokeWidth="1.2" strokeDasharray="3 3" />
        <text x="72" y="102" textAnchor="middle" fontSize="10" fill="var(--ink-muted)">
          {`Cell ${cell} (~5 km)`}
        </text>
        {destination && (
          <>
            <line
              className="schematic-path"
              x1="72"
              y1="60"
              x2={destX}
              y2="42"
              stroke="var(--accent)"
              strokeWidth="2.5"
              strokeDasharray="5 3"
            />
            <polygon points={`${destX},32 ${destX + 9},48 ${destX - 9},48`} fill="var(--accent)" />
            <text x={Math.min(232, destX)} y="24" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--ink)">
              {destKm !== null ? `${destKm.toFixed(1)} km` : "Shelter"}
            </text>
          </>
        )}
        {alternatives.slice(0, 2).map((alt, idx) => {
          const ax = 72 + scale(typeof alt.distanceKm === "number" ? alt.distanceKm : 1.5);
          const ay = idx === 0 ? 78 : 28;
          return (
            <circle key={alt.id || idx} cx={Math.min(258, ax)} cy={ay} r="4.5" fill="var(--chart)" />
          );
        })}
        <circle cx="72" cy="60" r="6" fill="var(--ink)" />
      </svg>
      <div>
        <h3>{title}</h3>
        <p className="muted" style={{ fontSize: "0.875rem", marginTop: "4px" }}>
          {note}
        </p>
        {destination && (
          <p className="tabular" style={{ fontWeight: 700, marginTop: "8px", fontSize: "0.95rem" }}>
            {destination.name}
            {destKm !== null ? ` (${destKm.toFixed(1)} km)` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
