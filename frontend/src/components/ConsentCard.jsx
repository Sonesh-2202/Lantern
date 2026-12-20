import React from "react";
import { Badge } from "./Badge.jsx";

export function ConsentCard({ card, onDecide, t }) {
  const { view, decision } = card;
  return (
    <div
      className="hub-consent"
      data-testid="consent-card"
      data-desk={view.deskLabel}
      data-decision={decision || undefined}
      role="group"
      aria-label={`${t("consent.title")} ${view.deskLabel}`}
    >
      <div className="hub-consent-head">
        <div className="hub-consent-title">
          {`${t("consent.title")} `}
          <strong>{view.deskLabel}</strong>
          {"?"}
        </div>
        <Badge variant="minor">{view.capability}</Badge>
      </div>
      <div className="hub-consent-sub">{view.deskOrigin}</div>
      <div className="hub-consent-req" data-testid="consent-sentence">
        {`“${view.sentence}”`}
      </div>
      <div className="hub-consent-cols">
        <div>
          <div className="hub-consent-label">{t("consent.receives")}</div>
          <ul className="hub-consent-list" data-testid="consent-reveals">
            {view.reveals.length ? (
              view.reveals.map((r, i) => (
                <li key={i}>{`${r.name}: ${r.text}${r.precision ? ` (${r.precision})` : ""}`}</li>
              ))
            ) : (
              <li>{t("consent.nothing")}</li>
            )}
          </ul>
        </div>
        <div>
          <div className="hub-consent-label">{t("consent.withheld")}</div>
          <ul className="hub-consent-list" data-testid="consent-withheld">
            {view.withheld.map((w, i) => (
              <li key={i}>{`${w.field}: ${w.reason}`}</li>
            ))}
          </ul>
        </div>
      </div>

      {decision ? (
        <div className="hub-consent-done">
          <Badge variant={decision === "allow" ? "ok" : "severe"}>
            {decision === "allow" ? t("consent.allowed") : t("consent.declined")}
          </Badge>
        </div>
      ) : (
        <div className="hub-consent-actions">
          <button
            type="button"
            className="btn btn-primary"
            data-testid="consent-allow"
            onClick={() => onDecide(card.id, "allow")}
          >
            {t("consent.allow")}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            data-testid="consent-decline"
            onClick={() => onDecide(card.id, "decline")}
          >
            {t("consent.decline")}
          </button>
        </div>
      )}
    </div>
  );
}
