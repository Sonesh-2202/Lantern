import React, { useState } from "react";
import { Badge } from "./Badge.jsx";
import { ConsentCard } from "./ConsentCard.jsx";
import { DistanceSchematic } from "./DistanceSchematic.jsx";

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
    return iso;
  }
}

export function HubSection({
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
          <h2 id="hub-heading">{t("hub.heading")}</h2>
          {hubUnreachable && (
            <div className="plan-error" role="alert">
              {t("hub.unreachable")}
            </div>
          )}
        </div>

        <div className="hub-grid">
          <div style={{ display: "grid", gap: "16px" }}>
            <form className="panel hub-setup-panel form-grid" onSubmit={handleSaveHousehold}>
              <h3>{t("hub.setup.heading")}</h3>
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
                  {t("hub.situation.makePlan")}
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
                  {`${t("hub.budget.label")}: ${budget.deskCallsUsed}/${budget.deskCallsLimit} (${t("hub.budget.reserved")})`}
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
                <p className="muted" style={{ fontSize: "0.9rem", marginTop: "12px" }}>
                  {t("hub.activity.empty")}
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

          <div style={{ display: "grid", gap: "16px" }}>
            <div className="panel panel-strong" aria-labelledby="plan-heading">
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
                <h3 id="plan-heading">{t("hub.plan.heading")}</h3>
                <div className="btn-row">
                  <button id="save-pack" type="button" className="btn btn-secondary" onClick={onSavePack}>
                    {t("hub.plan.save")}
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => window.print()}>
                    {t("hub.plan.print")}
                  </button>
                </div>
              </div>

              {(plan || unreviewed) && (
                <div className="plan-flags">
                  {(plan?.drill || plan?.includesDrillData) && <Badge variant="drill">{t("badge.drill")}</Badge>}
                  {plan?.includesDemoData && <Badge variant="demo">{t("badge.demo")}</Badge>}
                  {(unreviewed || plan?.textReview?.status === "unreviewed") && (
                    <Badge variant="unreviewed">{t("badge.unreviewed")}</Badge>
                  )}
                  {plan?.sources?.some((s) => s.verified === false) && (
                    <Badge variant="unverified">{t("badge.unverified")}</Badge>
                  )}
                  {plan?.warnings?.some((w) => w.code === "stale_hazard_data") && (
                    <Badge variant="stale">{t("badge.stale")}</Badge>
                  )}
                  {plan?.alertText?.some((a) => a.origin === "issuing_authority") && (
                    <Badge variant="minor">{t("hub.plan.originalText")}</Badge>
                  )}
                </div>
              )}

              {hasDeclinedDesk && (
                <p className="plan-error" role="status">
                  {t("hub.plan.declinedNotice")}
                </p>
              )}

              <p id="plan-error" className="plan-error" role="alert">
                {planError}
              </p>

              <div id="plan" className="plan-text">
                {planText || t("hub.plan.empty")}
              </div>

              {plan && (
                <>
                  <DistanceSchematic
                    destination={plan.destination}
                    alternatives={plan.alternatives}
                    cell="tf346"
                    title={t("hub.plan.schematic")}
                    note={t("hub.plan.schematicNote")}
                  />

                  <div className="plan-meta-grid">
                    {plan.route && (
                      <div className="meta-box">
                        <h4>{t("hub.plan.leaveBy")}</h4>
                        <p className="tabular" style={{ fontWeight: 700, fontSize: "1.1rem" }}>
                          {plan.route.leaveBy
                            ? formatShortTime(plan.route.leaveBy, plan.timeZone)
                            : plan.route.status}
                        </p>
                        {plan.route.assumptions?.length > 0 && (
                          <div style={{ fontSize: "0.85rem" }}>
                            <strong>{t("hub.plan.assumptions")}</strong>
                            <ul className="plain-list">
                              {plan.route.assumptions.map((a, i) => (
                                <li key={i}>{a}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {plan.route.unknowns?.length > 0 && (
                          <div style={{ fontSize: "0.85rem" }}>
                            <strong>{t("hub.plan.unknowns")}</strong>
                            <ul className="plain-list">
                              {plan.route.unknowns.map((u, i) => (
                                <li key={i}>{u}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="meta-box">
                      <h4>{t("hub.plan.sources")}</h4>
                      <ul className="plain-list" style={{ fontSize: "0.85rem" }}>
                        {plan.sources.map((s) => (
                          <li key={s.id}>
                            <span>{s.name}</span>
                            {s.fetchedAt && (
                              <span className="muted tabular">{` (${formatShortTime(s.fetchedAt, plan.timeZone)})`}</span>
                            )}
                            {s.kind === "drill" && (
                              <>
                                {" "}
                                <Badge variant="drill">{t("badge.drill")}</Badge>
                              </>
                            )}
                            {s.kind === "demo" && (
                              <>
                                {" "}
                                <Badge variant="demo">{t("badge.demo")}</Badge>
                              </>
                            )}
                            {s.verified === false && (
                              <>
                                {" "}
                                <Badge variant="unverified">{t("badge.unverified")}</Badge>
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div id="assistant" className="panel" aria-labelledby="assistant-heading">
              <h3 id="assistant-heading" style={{ marginBottom: "6px" }}>
                {t("assistant.heading")}
              </h3>
              <p className="muted" style={{ fontSize: "0.9rem", marginBottom: "12px" }}>
                {t("assistant.lead")}
              </p>
              <div id="agent-app">
                <div data-ns-slot="header" />
                <div className="assistant-panels">
                  <div data-ns-slot="chat" />
                  <div data-ns-slot="agents" />
                </div>
                <div id="hub-cards" aria-live="polite">
                  {cards.map((card) => (
                    <ConsentCard key={card.id} card={card} onDecide={onDecideCard} t={t} />
                  ))}
                </div>
                <div data-ns-slot="settings" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
