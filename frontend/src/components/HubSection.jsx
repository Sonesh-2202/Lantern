import React, { useState } from "react";
import { Badge } from "./Badge.jsx";
import { ConsentCard } from "./ConsentCard.jsx";
import { NetworkStrip } from "./NetworkStrip.jsx";
import { PlanMatrix } from "./PlanMatrix.jsx";
import { ActionHub } from "./ActionHub.jsx";
import { PrivacyProofPanel } from "./PrivacyProofPanel.jsx";

export function HubSection({
  desks,
  deskTelemetry,
  rawDesks,
  locationPresets,
  locationPreset,
  onSelectLocation,
  onUseMyLocation,
  geoStatus,
  cell,
  situation,
  onSituationChange,
  drill,
  onDrillChange,
  onMakePlan,
  onRunDrill,
  onRecheck,
  onSavePack,
  onApplyHousehold,
  householdSetup,
  cards,
  onDecideCard,
  activity,
  planText,
  planError,
  snapshot,
  receipts,
  onSimulateAttack,
  attackResults,
  hubUnreachable,
  lang,
  t,
}) {
  const [people, setPeople] = useState(householdSetup.people);
  const [mobility, setMobility] = useState(householdSetup.mobility);
  const [power, setPower] = useState(householdSetup.power);
  const [fridge, setFridge] = useState(householdSetup.fridge);
  const [pets, setPets] = useState(householdSetup.pets);
  const [setupSaved, setSetupSaved] = useState(false);

  const plan = snapshot?.plan || null;
  const budget = snapshot?.budget || { deskCallsUsed: 0, deskCallsLimit: 4, firstPlanDeskCalls: 3, elapsedMs: 0, seconds: 90 };
  const hasDeclinedDesk = Array.isArray(snapshot?.desks)
    ? snapshot.desks.some((d) => d.decision === "declined" || d.decision === "failed" || d.decision === "not_available")
    : false;
  const unreviewed = lang !== "en";
  const rogueBlocked = receipts.filter((r) => r.decision === "auto_declined").length;

  const handleSaveHousehold = (e) => {
    e.preventDefault();
    onApplyHousehold({ people, mobility, power, fridge, pets });
    setSetupSaved(true);
    window.setTimeout(() => setSetupSaved(false), 3000);
  };

  return (
    <section id="hub" className="section" aria-labelledby="hub-heading">
      <div className="wrap">
        <div className="section-head">
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: "12px" }}>
            <div>
              <h2 id="hub-heading">{t("hub.heading")}</h2>
              <p className="muted" style={{ marginTop: "4px" }}>
                Three independent agent desks answer public facts; your browser matches your private needs locally.
              </p>
            </div>
            <div className="loc-picker" role="group" aria-label="Area location selector">
              {locationPresets.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  className={`loc-chip${locationPreset?.id === loc.id ? " loc-chip-active" : ""}`}
                  onClick={() => onSelectLocation(loc.id)}
                >
                  {loc.shortName}
                </button>
              ))}
              <button type="button" className="loc-chip loc-chip-geo" onClick={onUseMyLocation}>
                Use my GPS
              </button>
            </div>
          </div>
          {geoStatus && <p className="muted" style={{ fontSize: "0.82rem", marginTop: "6px" }} role="status">{geoStatus}</p>}
          {hubUnreachable && (
            <div className="plan-error" role="alert">
              {t("hub.unreachable")}
            </div>
          )}
        </div>

        {/* Live 3-Origin Agent Network Visualizer */}
        <NetworkStrip
          desks={desks}
          deskTelemetry={deskTelemetry}
          cell={cell}
          activeCards={cards}
          rogueBlocked={rogueBlocked}
        />

        <div className="hub-grid">
          <div style={{ display: "grid", gap: "16px", alignContent: "start" }}>
            <form className="panel hub-setup-panel form-grid" onSubmit={handleSaveHousehold}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3>{t("hub.setup.heading")}</h3>
                <Badge variant="ok">local only</Badge>
              </div>
              <div className="inline-fields">
                <div className="field">
                  <label htmlFor="hh-people">{t("hub.setup.people")}</label>
                  <input
                    id="hh-people"
                    type="number"
                    min="1"
                    max="20"
                    value={people}
                    onChange={(e) => setPeople(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="hh-pets">{t("hub.setup.pets")}</label>
                  <input
                    id="hh-pets"
                    type="number"
                    min="0"
                    max="10"
                    value={pets}
                    onChange={(e) => setPets(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="hh-mobility">{t("hub.setup.mobility")}</label>
                <select id="hh-mobility" value={mobility} onChange={(e) => setMobility(e.target.value)}>
                  <option value="full">{t("hub.setup.mob.full")}</option>
                  <option value="limited">{t("hub.setup.mob.limited")}</option>
                  <option value="wheelchair">{t("hub.setup.mob.wheelchair")}</option>
                </select>
              </div>
              <label className="check-row">
                <input type="checkbox" checked={power} onChange={(e) => setPower(e.target.checked)} />
                <span>{t("hub.setup.power")}</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={fridge} onChange={(e) => setFridge(e.target.checked)} />
                <span>{t("hub.setup.fridge")}</span>
              </label>
              <div className="btn-row">
                <button type="submit" className="btn btn-secondary">
                  {t("hub.setup.apply")}
                </button>
                {setupSaved && <span className="muted" role="status">{t("hub.setup.applied")}</span>}
              </div>
            </form>

            <div className="panel panel-strong form-grid">
              <h3 id="situation-heading">{t("hub.situation.heading")}</h3>
              <div className="field">
                <label htmlFor="situation">{t("hub.situation.label")}</label>
                <textarea
                  id="situation"
                  aria-label={t("hub.situation.label")}
                  value={situation}
                  onChange={(e) => onSituationChange(e.target.value)}
                />
              </div>
              <div className="btn-row">
                <button id="make-plan" type="button" className="btn btn-primary" onClick={onMakePlan}>
                  Check live desks & build plan
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={!plan || budget.deskCallsUsed >= budget.deskCallsLimit}
                  onClick={onRecheck}
                >
                  {t("hub.situation.recheck")}
                </button>
              </div>

              <div className="field" style={{ borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
                <label htmlFor="drill">{t("hub.situation.drillLabel")}</label>
                <div className="btn-row">
                  <select
                    id="drill"
                    aria-label="Drill scenario"
                    className="lang-select"
                    value={drill}
                    onChange={(e) => onDrillChange(e.target.value)}
                  >
                    <option value="">{t("hub.situation.noDrill")}</option>
                    <option value="cyclone">{t("hub.situation.cycloneDrill")}</option>
                    <option value="flood">{t("hub.situation.floodDrill")}</option>
                  </select>
                  <button id="run-drill" type="button" className="btn btn-secondary" onClick={onRunDrill}>
                    {t("hub.situation.startDrill")}
                  </button>
                </div>
              </div>
            </div>

            <div className="panel">
              <div className="budget-row">
                <span>{t("hub.activity.heading")}</span>
                <span className="tabular muted">
                  {`${t("hub.budget.label")}: ${budget.deskCallsUsed}/${budget.deskCallsLimit}`}
                </span>
              </div>
              <div className="budget-meter" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="budget-pip"
                    data-used={i < budget.deskCallsUsed ? "true" : "false"}
                    data-reserved={i === 3 && budget.deskCallsUsed < 4 ? "true" : "false"}
                  />
                ))}
              </div>
              {activity.length === 0 ? (
                <p className="muted" style={{ fontSize: "0.86rem", marginTop: "10px" }}>
                  No desk calls yet. Run a drill or live check to see each origin respond.
                </p>
              ) : (
                <ul className="activity-list" aria-live="polite">
                  {activity.map((item) => (
                    <li key={item.id} className="activity-item">
                      <span>
                        <strong>{item.label}</strong>
                        {item.detail ? ` — ${item.detail}` : ""}
                      </span>
                      <Badge
                        variant={
                          item.status === "received"
                            ? "ok"
                            : item.status === "declined" || item.status === "failed"
                            ? "severe"
                            : "minor"
                        }
                      >
                        {item.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div style={{ display: "grid", gap: "16px", alignContent: "start" }}>
            {/* Consent cards sit right at the top of the right column when active */}
            <div className="panel" aria-labelledby="consent-heading" style={cards.some((c) => !c.decision) ? { borderColor: "var(--accent)", borderWidth: "2px" } : undefined}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                <h3 id="consent-heading">{t("hub.consent.heading")}</h3>
                <Badge variant={cards.some((c) => !c.decision) ? "drill" : "ok"}>
                  {cards.some((c) => !c.decision) ? "action required" : "firewall armed"}
                </Badge>
              </div>
              <div id="hub-cards">
                {cards.length === 0 ? (
                  <p className="muted" style={{ fontSize: "0.875rem" }}>
                    Before any desk is contacted, an exact-sentence approval card appears here so you control what leaves.
                  </p>
                ) : (
                  cards.map((c) => (
                    <ConsentCard key={c.id} card={c} onDecide={onDecideCard} t={t} />
                  ))
                )}
              </div>

              <details className="runtime-disclosure">
                <summary>{t("hub.runtime.heading")}</summary>
                <div id="agent-app" aria-label="Browser agent runtime" style={{ marginTop: "12px" }} />
              </details>
            </div>

            {/* Structured Constraint-Match Plan Matrix */}
            <div className="panel panel-strong" aria-labelledby="plan-heading">
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <h3 id="plan-heading">{t("hub.plan.heading")}</h3>
                  {(unreviewed || plan?.textReview?.status === "unreviewed") && (
                    <Badge variant="unreviewed">{t("badge.unreviewed")}</Badge>
                  )}
                </div>
                <div className="btn-row">
                  <button id="save-pack" type="button" className="btn btn-secondary" onClick={onSavePack}>
                    {t("hub.plan.save")}
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => window.print()}>
                    {t("hub.plan.print")}
                  </button>
                </div>
              </div>

              {hasDeclinedDesk && (
                <p className="plan-error" role="status">
                  {t("hub.plan.declinedNotice")}
                </p>
              )}

              <PlanMatrix
                plan={plan}
                planText={planText}
                planError={planError}
                rawDesks={rawDesks}
                householdSetup={householdSetup}
                cell={cell}
                emptyLabel="Click Check live desks & build plan (or Run a 30-second drill) to assemble a constraint-matched plan from all three desks."
                schematicTitle={t("hub.plan.schematic")}
                schematicNote={t("hub.plan.schematicNote")}
              />
            </div>

            {/* Real Agentic Crisis Actions: Helplines, Call Script, Check-In, Field Report */}
            <ActionHub
              plan={plan}
              locationPreset={locationPreset}
              householdSetup={householdSetup}
              cell={cell}
            />

            {/* Side-by-Side Privacy Proof + 1-Click Rogue Desk Attack */}
            <PrivacyProofPanel
              receipts={receipts}
              cell={cell}
              householdSetup={householdSetup}
              shelterOrigin={desks?.shelter?.origin}
              onSimulateAttack={onSimulateAttack}
              attackResults={attackResults}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
