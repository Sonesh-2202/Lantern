import React from "react";
import { Badge } from "./Badge.jsx";
import { ReceiptReplay } from "./ReceiptReplay.jsx";
import { DistanceSchematic } from "./DistanceSchematic.jsx";

const SAMPLE_SENTENCE =
  "Find open shelters near geohash area tf346 for 2 people; needs: power for a medical device.";

export function LandingSection({ desks, replayData, onStartDrill, onNavigate, t }) {
  const hazardHref = desks?.hazard?.origin || null;
  const shelterHref = desks?.shelter?.origin || null;
  const careHref = desks?.care?.origin || null;

  return (
    <>
      <section id="landing" className="hero" aria-labelledby="hero-title">
        <div className="wrap hero-grid">
          <div className="hero-copy hero-stagger">
            <h1 id="hero-title">{t("hero.title")}</h1>
            <p className="hero-lead">{t("hero.lead")}</p>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onStartDrill("flood")}
              >
                {t("hero.cta.drill")}
              </button>
              <a
                className="btn btn-secondary"
                href="#hub"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("#hub");
                }}
              >
                {t("hero.cta.openHub")}
              </a>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => onStartDrill("cyclone")}
              >
                {t("hero.cta.cyclone")}
              </button>
            </div>
            <p className="hero-note">{t("hero.drillNote")}</p>
          </div>

          <div className="hero-diagram hero-stagger">
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              <Badge variant="drill">{t("badge.drill")}</Badge>
              <Badge variant="demo">{t("badge.demo")}</Badge>
            </div>
            <DistanceSchematic
              stacked
              destination={{ name: "DEMO DATA: Community Hall Adyar", distanceKm: 1.4 }}
              alternatives={[
                { id: "alt-1", distanceKm: 2.1 },
                { id: "alt-2", distanceKm: 2.7 },
              ]}
              cell="tf346"
              title={t("hub.plan.schematic")}
              note={t("hub.plan.schematicNote")}
            />
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="replay-heading">
        <div className="wrap">
          <div className="section-head">
            <h2 id="replay-heading">{t("replay.heading")}</h2>
            <p className="muted">{t("replay.lead")}</p>
          </div>
          <ReceiptReplay data={replayData} t={t} />
        </div>
      </section>

      <section id="desks" className="section" aria-labelledby="desks-heading">
        <div className="wrap">
          <div className="section-head">
            <h2 id="desks-heading">{t("desks.heading")}</h2>
            <p className="muted">{t("desks.lead")}</p>
          </div>
          <div className="desk-list">
            <div className="desk-row">
              <h3>{t("desk.hazard.name")}</h3>
              <p className="muted">{t("desk.hazard.desc")}</p>
              {hazardHref && (
                <a className="btn btn-secondary" href={hazardHref}>
                  {t("desk.open")}
                </a>
              )}
            </div>
            <div className="desk-row">
              <h3>{t("desk.shelter.name")}</h3>
              <p className="muted">{t("desk.shelter.desc")}</p>
              {shelterHref && (
                <a className="btn btn-secondary" href={shelterHref}>
                  {t("desk.open")}
                </a>
              )}
            </div>
            <div className="desk-row">
              <h3>{t("desk.care.name")}</h3>
              <p className="muted">{t("desk.care.desc")}</p>
              {careHref && (
                <a className="btn btn-secondary" href={careHref}>
                  {t("desk.open")}
                </a>
              )}
            </div>
          </div>
        </div>
      </section>

      <section id="privacy" className="section" aria-labelledby="privacy-heading">
        <div className="wrap">
          <div className="section-head">
            <h2 id="privacy-heading">{t("privacy.heading")}</h2>
          </div>
          <div className="privacy-grid">
            <div className="panel">
              <h3 style={{ marginBottom: "10px" }}>{t("privacy.sentLabel")}</h3>
              <p className="quote-block">{`“${SAMPLE_SENTENCE}”`}</p>
              <p className="muted" style={{ fontSize: "0.875rem", marginTop: "10px" }}>
                {t("disclaimer.official")}
              </p>
            </div>
            <div className="panel">
              <h3 style={{ marginBottom: "10px" }}>{t("privacy.stayedLabel")}</h3>
              <ul className="plain-list">
                <li>{t("privacy.stay.names")}</li>
                <li>{t("privacy.stay.contacts")}</li>
                <li>{t("privacy.stay.address")}</li>
                <li>{t("privacy.stay.vehicle")}</li>
                <li>{t("privacy.stay.history")}</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section id="publish" className="section" aria-labelledby="publish-heading">
        <div className="wrap">
          <div className="section-head">
            <h2 id="publish-heading">{t("publish.heading")}</h2>
            <p className="muted">{t("publish.lead")}</p>
          </div>
          <div className="poster-sample">
            <div style={{ display: "grid", gap: "8px" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                <Badge variant="demo">{t("badge.demo")}</Badge>
                <strong>{t("publish.posterHeading")}</strong>
              </div>
              <p className="muted" style={{ fontSize: "0.92rem" }}>
                {t("publish.posterSub")}
              </p>
              <p className="tabular" style={{ fontSize: "0.875rem" }}>
                {"Muster point: Courtyard Gate B  |  Emergency: 112  |  Schema validator: tools/validator/index.html"}
              </p>
              <div className="btn-row" style={{ marginTop: "6px" }}>
                <a
                  className="btn btn-secondary"
                  href="mailto:lantern-resilience@example.org?subject=Lantern%20Resilience%20Desk%20Template"
                >
                  {t("publish.posterMail")}
                </a>
                <a
                  className="btn btn-quiet"
                  href="https://github.com/Sonesh-2202/Lantern/blob/main/PUBLISHING.md"
                >
                  {t("publish.validator")}
                </a>
              </div>
            </div>
            <svg
              width="88"
              height="88"
              viewBox="0 0 88 88"
              role="img"
              aria-label="Sample poster QR placement frame"
            >
              <rect x="2" y="2" width="84" height="84" fill="var(--surface)" stroke="var(--ink)" strokeWidth="2" />
              <rect x="10" y="10" width="22" height="22" fill="none" stroke="var(--ink)" strokeWidth="4" />
              <rect x="17" y="17" width="8" height="8" fill="var(--ink)" />
              <rect x="56" y="10" width="22" height="22" fill="none" stroke="var(--ink)" strokeWidth="4" />
              <rect x="63" y="17" width="8" height="8" fill="var(--ink)" />
              <rect x="10" y="56" width="22" height="22" fill="none" stroke="var(--ink)" strokeWidth="4" />
              <rect x="17" y="63" width="8" height="8" fill="var(--ink)" />
              <rect x="42" y="42" width="8" height="8" fill="var(--ink)" />
              <rect x="56" y="48" width="10" height="6" fill="var(--ink)" />
              <rect x="46" y="62" width="14" height="6" fill="var(--ink)" />
              <rect x="68" y="66" width="10" height="10" fill="var(--ink)" />
            </svg>
          </div>
        </div>
      </section>
    </>
  );
}
