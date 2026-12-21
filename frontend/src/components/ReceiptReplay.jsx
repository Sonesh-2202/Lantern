import React, { useEffect, useState } from "react";
import { Badge } from "./Badge.jsx";

export function ReceiptReplay({ data, t }) {
  const events = data?.events || [];
  const [visibleCount, setVisibleCount] = useState(events.length);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (visibleCount >= events.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setVisibleCount((c) => c + 1), 650);
    return () => window.clearTimeout(timer);
  }, [playing, visibleCount, events.length]);

  if (!data || !events.length) return null;

  const baseMs = new Date(events[0].at).getTime();

  return (
    <div className="replay-box">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
          <Badge variant="drill">{t("badge.drill")}</Badge>
          {data.planSummary?.includesDemoData && <Badge variant="demo">{t("badge.demo")}</Badge>}
          <span className="muted tabular" style={{ fontSize: "0.875rem", fontWeight: 600 }}>
            {`${data.receipts?.length || 0} receipts`}
          </span>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              if (visibleCount >= events.length) setVisibleCount(1);
              setPlaying((p) => !p);
            }}
          >
            {playing ? t("replay.pause") : t("replay.play")}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setPlaying(false);
              setVisibleCount(events.length);
            }}
          >
            {t("replay.skip")}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              setPlaying(false);
              setVisibleCount(1);
            }}
          >
            {t("replay.reset")}
          </button>
        </div>
      </div>

      <ol className="replay-list" aria-live="polite">
        {events.slice(0, visibleCount).map((ev, idx) => {
          const offset = Math.max(0, new Date(ev.at).getTime() - baseMs);
          const isActive = idx === visibleCount - 1;
          return (
            <li key={`${ev.kind}-${idx}`} className="replay-item" data-active={isActive ? "true" : "false"}>
              <span className="replay-step-time">{`+${(offset / 1000).toFixed(1)}s`}</span>
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                  {ev.kind === "consent_card" && `Consent card: ${ev.desk} (${ev.capability})`}
                  {ev.kind === "outbound_request" && `Sent to ${ev.label}: ${ev.origin}`}
                  {ev.kind === "desk_reply" && `Reply from ${ev.desk}: ${ev.label}`}
                </div>
                {ev.sentence && <div className="replay-sentence">{`“${ev.sentence}”`}</div>}
                {ev.kind === "consent_card" && (
                  <p className="muted" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                    {`Reveals ${ev.reveals?.length || 0} field(s); withheld ${ev.withheld?.length || 0} field(s).`}
                  </p>
                )}
                {ev.kind === "outbound_request" && (
                  <p className="muted tabular" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                    {`Payload: ${JSON.stringify(ev.request)}`}
                  </p>
                )}
                {ev.kind === "desk_reply" && (
                  <p className="muted tabular" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                    {ev.alerts !== undefined ? `${ev.alerts} alert record(s) (${ev.label})` : `${ev.matches} shelter match(es) (${ev.label})`}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {visibleCount >= events.length && data.planSummary?.destination && (
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: "12px", fontSize: "0.92rem" }}>
          <strong>{`${t("replay.destination")}: `}</strong>
          <span>{data.planSummary.destination.name}</span>
          <span className="muted tabular">{` (${data.planSummary.warningCount} warnings, ${data.planSummary.stepCount} steps, ${data.planSummary.goBagCount} go-bag items)`}</span>
        </div>
      )}
    </div>
  );
}
