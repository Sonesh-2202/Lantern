import React from "react";
import { Badge } from "./Badge.jsx";
import { DistanceSchematic } from "./DistanceSchematic.jsx";

function stripTagPrefix(name = "") {
  return String(name).replace(/^(DEMO DATA|DRILL DATA|DRILL):\s*/i, "").trim();
}

function formatShortTime(iso, timeZone = "Asia/Kolkata") {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

function CapPill({ label, value }) {
  if (value === true) return <span className="cap-pill cap-yes">{`✓ ${label}`}</span>;
  if (value === false) return <span className="cap-pill cap-no">{`✕ ${label}`}</span>;
  return <span className="cap-pill cap-unk">{`? ${label}`}</span>;
}

function exclusionReasons(shelter, householdSetup) {
  const reasons = [];
  if (shelter.status === "closed") reasons.push("closed");
  if (shelter.status === "full") reasons.push("at full capacity");
  if (householdSetup?.power && shelter.power?.mains === false && shelter.power?.generator === false) {
    reasons.push("no mains or generator power");
  } else if (householdSetup?.power && shelter.power?.generator === false) {
    reasons.push("no backup generator (ranked below generator-backed shelter)");
  }
  if (householdSetup?.fridge && shelter.refrigeration === false) {
    reasons.push("no refrigeration");
  }
  if ((householdSetup?.mobility === "wheelchair" || householdSetup?.mobility === "limited") && shelter.accessibility?.wheelchair === false) {
    reasons.push("not wheelchair accessible");
  }
  if (householdSetup?.pets > 0 && shelter.pets?.allowed === false) {
    reasons.push("pets not allowed");
  }
  if (Array.isArray(shelter.flags)) {
    for (const f of shelter.flags) {
      if (/no generator|no fridge|pets not accepted|far on foot/i.test(f) && !reasons.some((r) => r.includes(f.toLowerCase()))) {
        reasons.push(f);
      }
    }
  }
  return reasons;
}

export function PlanMatrix({
  plan,
  planText,
  planError,
  rawDesks,
  householdSetup,
  cell,
  emptyLabel,
  schematicTitle,
  schematicNote,
}) {
  if (!plan) {
    return (
      <div id="plan" className="plan-empty-state">
        {planError && <p id="plan-error" className="plan-error" role="alert">{planError}</p>}
        <p className="muted">{emptyLabel}</p>
      </div>
    );
  }

  const hazardFacts = rawDesks?.hazard || null;
  const shelterFacts = rawDesks?.shelter || null;
  const careFacts = rawDesks?.care || null;

  const isDrill = Boolean(plan.drill || plan.includesDrillData);
  const isDemo = Boolean(plan.includesDemoData);

  const rawShelters = Array.isArray(shelterFacts?.matches) ? shelterFacts.matches : [];
  const excludedShelters = Array.isArray(shelterFacts?.excluded) ? shelterFacts.excluded : [];
  const primaryId = plan.destination?.id || null;
  const primaryRaw = rawShelters.find((s) => s.id === primaryId) || rawShelters[0] || null;
  const otherShelters = rawShelters.filter((s) => s.id !== primaryRaw?.id);

  const careNodes = Array.isArray(careFacts?.matches) ? careFacts.matches.slice(0, 4) : [];
  const alerts = Array.isArray(hazardFacts?.alerts) ? hazardFacts.alerts : [];
  const quakes = Array.isArray(hazardFacts?.quakes) ? hazardFacts.quakes.slice(0, 3) : [];
  const flood = hazardFacts?.flood || null;

  const travelMin = plan.route?.travelMinutes;
  const etaLabel = travelMin
    ? `${travelMin.min ?? travelMin.low ?? "?"}–${travelMin.max ?? travelMin.high ?? "?"} min`
    : plan.route?.status || "—";

  const alertLevel = plan.warnings?.some((w) => w.level === "danger")
    ? "severe"
    : plan.warnings?.some((w) => w.level === "warning")
    ? "drill"
    : "ok";

  const headlineAlert = alerts[0] || null;

  return (
    <div id="plan" className="plan-matrix">
      {planError && <p id="plan-error" className="plan-error" role="alert">{planError}</p>}

      {/* Top operational summary */}
      <div className={`op-hero op-hero-${alertLevel}`}>
        <div className="op-hero-main">
          <div className="op-hero-badges">
            {headlineAlert ? (
              <Badge variant={alertLevel === "severe" ? "extreme" : "drill"}>
                {`${headlineAlert.severity || "ALERT"} · ${stripTagPrefix(headlineAlert.event)}`}
              </Badge>
            ) : (
              <Badge variant="ok">No active official alerts</Badge>
            )}
            {isDrill && <Badge variant="drill">Practice drill</Badge>}
            {isDemo && <Badge variant="demo">Demo shelters</Badge>}
            <Badge variant={plan.confidence?.level === "high" ? "ok" : "minor"}>
              {`Confidence: ${plan.confidence?.level || "medium"}`}
            </Badge>
          </div>
          <h4 className="op-hero-title">
            {plan.destination
              ? `Best match: ${stripTagPrefix(plan.destination.name)}`
              : "No open shelter matched your constraints"}
          </h4>
          {headlineAlert?.instruction && (
            <p className="op-hero-sub">
              <strong>Authority instruction:</strong> {headlineAlert.instruction}
            </p>
          )}
        </div>

        <div className="op-metrics tabular">
          <div className="op-metric">
            <span className="op-metric-label">Distance</span>
            <span className="op-metric-val">
              {typeof plan.destination?.distanceKm === "number" ? `${plan.destination.distanceKm.toFixed(1)} km` : "—"}
            </span>
          </div>
          <div className="op-metric">
            <span className="op-metric-label">Est. travel</span>
            <span className="op-metric-val">{etaLabel}</span>
          </div>
          <div className="op-metric">
            <span className="op-metric-label">Leave by</span>
            <span className="op-metric-val">
              {plan.route?.leaveBy ? formatShortTime(plan.route.leaveBy, plan.timeZone) : "Ready"}
            </span>
          </div>
        </div>
      </div>

      {/* Live / Hazard Desk telemetry row */}
      {hazardFacts && (
        <div className="telemetry-grid">
          <div className="tel-card">
            <span className="tel-label">Official CAP Feeds</span>
            <strong className="tel-val">
              {hazardFacts.coverage?.feeds?.length > 0
                ? `${hazardFacts.coverage.feeds.length} connected`
                : isDrill ? "Drill fixture" : "No feed for area"}
            </strong>
            <span className="tel-sub muted">
              {hazardFacts.coverage?.feeds?.map((f) => f.authority).slice(0, 1).join(", ") || "Checked by hub against WMO register"}
            </span>
          </div>
          <div className="tel-card">
            <span className="tel-label">River Flood Model</span>
            <strong className="tel-val">
              {flood?.peak?.ratio != null ? `${flood.peak.ratio}× usual` : flood?.level || "Normal"}
            </strong>
            <span className="tel-sub muted">GloFAS estimate via Open-Meteo</span>
          </div>
          <div className="tel-card">
            <span className="tel-label">Nearby Earthquakes</span>
            <strong className="tel-val">
              {quakes.length > 0 ? `M${quakes[0].magnitude} (${quakes[0].distanceKm ?? "?"} km)` : "0 nearby"}
            </strong>
            <span className="tel-sub muted">USGS past 24h feed</span>
          </div>
        </div>
      )}

      {/* Constraint-Match Shelter Matrix */}
      <div className="matrix-section">
        <div className="matrix-head">
          <h4>Shelter Constraint-Match Matrix</h4>
          <span className="muted" style={{ fontSize: "0.82rem" }}>
            Matched locally in your browser against your private household needs
          </span>
        </div>

        {primaryRaw ? (
          <div className="shelter-card shelter-card-primary">
            <div className="shelter-card-top">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <Badge variant="ok">PRIMARY MATCH</Badge>
                  <strong>{stripTagPrefix(primaryRaw.name)}</strong>
                </div>
                <div className="muted" style={{ fontSize: "0.82rem", marginTop: "3px" }}>
                  {`Source: ${primaryRaw.source === "osm" ? "OpenStreetMap (unverified)" : primaryRaw.source === "demo" ? "Curated DEMO record" : primaryRaw.publisher || "Shelter desk"}`}
                  {primaryRaw.freshness && primaryRaw.freshness !== "fresh" ? ` · ${primaryRaw.freshness}` : ""}
                </div>
              </div>
              <div className="shelter-dist tabular">
                {typeof plan.destination?.distanceKm === "number"
                  ? `${plan.destination.distanceKm.toFixed(1)} km`
                  : primaryRaw.distanceKm != null ? `${Number(primaryRaw.distanceKm).toFixed(1)} km` : ""}
              </div>
            </div>

            <div className="cap-row">
              <CapPill label="Step-free" value={primaryRaw.accessibility?.wheelchair} />
              <CapPill label="Generator" value={primaryRaw.power?.generator ?? primaryRaw.power?.mains} />
              <CapPill label="Fridge" value={primaryRaw.refrigeration} />
              <CapPill label="Pets" value={primaryRaw.pets?.allowed} />
              {primaryRaw.capacity?.available != null && (
                <span className="cap-pill cap-info tabular">
                  {`${primaryRaw.capacity.available}/${primaryRaw.capacity.total ?? "?"} open`}
                </span>
              )}
            </div>
          </div>
        ) : plan.destination ? (
          <div className="shelter-card shelter-card-primary">
            <div className="shelter-card-top">
              <strong>{stripTagPrefix(plan.destination.name)}</strong>
              <span className="shelter-dist tabular">
                {typeof plan.destination.distanceKm === "number" ? `${plan.destination.distanceKm.toFixed(1)} km` : ""}
              </span>
            </div>
          </div>
        ) : null}

        {(otherShelters.length > 0 || excludedShelters.length > 0) && (
          <div className="shelter-alt-grid">
            {otherShelters.slice(0, 4).map((s) => {
              const excluded = exclusionReasons(s, householdSetup);
              return (
                <div key={s.id} className={`shelter-card${excluded.length ? " shelter-card-excluded" : ""}`}>
                  <div className="shelter-card-top">
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        <Badge variant={excluded.length ? "drill" : "minor"}>
                          {excluded.length ? "RANKED LOWER" : "BACKUP"}
                        </Badge>
                        <strong style={{ fontSize: "0.92rem" }}>{stripTagPrefix(s.name)}</strong>
                      </div>
                      {excluded.length > 0 && (
                        <div className="excl-reason">{`Why ranked lower: ${excluded.join("; ")}`}</div>
                      )}
                    </div>
                    <span className="shelter-dist tabular" style={{ fontSize: "0.9rem" }}>
                      {s.distanceKm != null ? `${Number(s.distanceKm).toFixed(1)} km` : ""}
                    </span>
                  </div>
                  <div className="cap-row">
                    <CapPill label="Step-free" value={s.accessibility?.wheelchair} />
                    <CapPill label="Generator" value={s.power?.generator ?? s.power?.mains} />
                    <CapPill label="Fridge" value={s.refrigeration} />
                    <CapPill label="Pets" value={s.pets?.allowed} />
                  </div>
                </div>
              );
            })}
            {excludedShelters.slice(0, 3).map((ex) => (
              <div key={ex.id} className="shelter-card shelter-card-excluded">
                <div className="shelter-card-top">
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <Badge variant="extreme">EXCLUDED</Badge>
                      <strong style={{ fontSize: "0.92rem" }}>{stripTagPrefix(ex.name)}</strong>
                    </div>
                    <div className="excl-reason">{`Ruled out: ${(ex.reasons || []).join("; ")}`}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Independent Care Desk Nodes */}
      {careNodes.length > 0 && (
        <div className="matrix-section">
          <div className="matrix-head">
            <h4>Care & Backup Power Nodes</h4>
            <span className="muted" style={{ fontSize: "0.82rem" }}>From independent Care Desk</span>
          </div>
          <div className="care-grid">
            {careNodes.map((c) => (
              <div key={c.id} className="care-card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                  <Badge variant={c.status === "open" ? "ok" : c.status === "closed" ? "extreme" : "minor"}>
                    {String(c.kind || "care").replace(/_/g, " ")}
                  </Badge>
                  <span className="tabular muted" style={{ fontSize: "0.82rem" }}>
                    {c.distanceKm != null ? `${Number(c.distanceKm).toFixed(1)} km` : ""}
                  </span>
                </div>
                <strong style={{ fontSize: "0.9rem", marginTop: "6px", display: "block" }}>
                  {stripTagPrefix(c.name)}
                </strong>
                <div className="muted" style={{ fontSize: "0.8rem", marginTop: "2px" }}>
                  {`${c.status || "unknown"}${c.hours ? ` · ${stripTagPrefix(c.hours)}` : ""}`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Upgraded local SVG schematic */}
      <DistanceSchematic
        destination={plan.destination ? { ...plan.destination, name: stripTagPrefix(plan.destination.name) } : null}
        alternatives={plan.alternatives}
        careNodes={careNodes}
        cell={cell || "tf346"}
        title={schematicTitle}
        note={schematicNote}
      />

      {/* Collapse generic filler (Go-Bag & raw plain text) so unique agentic features lead */}
      <details className="appendix-details">
        <summary>
          {`Generic go-bag checklist (${plan.goBag?.length || 0} items) & plain-text export view`}
        </summary>
        <div className="appendix-body">
          {Array.isArray(plan.goBag) && plan.goBag.length > 0 && (
            <ul className="gobag-grid">
              {plan.goBag.map((g, i) => (
                <li key={`${g.item}-${i}`}>
                  <label className="check-row">
                    <input type="checkbox" />
                    <span>{String(g.item).replace(/_/g, " ")}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <pre className="plan-raw-pre">{planText}</pre>
        </div>
      </details>

      {/* Attribution */}
      {plan.attribution?.length > 0 && (
        <p className="muted" style={{ fontSize: "0.78rem" }}>
          {plan.attribution.join(" · ")}
        </p>
      )}
    </div>
  );
}
