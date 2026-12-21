import React from "react";
import { Badge } from "./Badge.jsx";

function hostOf(url) {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function statusVariant(status) {
  if (status === "received" || status === "allowed") return "ok";
  if (status === "awaiting") return "drill";
  if (status === "blocked" || status === "declined" || status === "auto_declined") return "extreme";
  if (status === "failed" || status === "error") return "severe";
  return "minor";
}

function statusLabel(status) {
  if (status === "received") return "verified reply";
  if (status === "awaiting") return "awaiting consent";
  if (status === "calling") return "fetching…";
  if (status === "declined") return "declined";
  if (status === "blocked") return "blocked";
  if (status === "failed" || status === "error") return "unreachable";
  return "standby";
}

export function NetworkStrip({ desks, deskTelemetry, cell, activeCards = [], rogueBlocked = 0 }) {
  const nodes = [
    { key: "hazard", name: "Hazard Desk", role: "CAP alerts · Flood · Quakes", data: desks?.hazard },
    { key: "shelter", name: "Shelter Desk", role: "Open beds · Power · Access", data: desks?.shelter },
    { key: "care", name: "Care Desk", role: "Hospitals · Oxygen · Power", data: desks?.care },
  ];

  const cardByType = (type) =>
    activeCards.find((c) => !c.decision && (c.view?.deskLabel || "").toLowerCase().includes(type));

  return (
    <div className="network-strip" aria-label="Live multi-agent network">
      <div className="net-node net-node-hub">
        <div className="net-node-top">
          <strong>Your Browser Hub</strong>
          <Badge variant="ok">local vault</Badge>
        </div>
        <div className="net-node-meta">
          <span>{cell ? `Coarsens to ${cell} (~5 km)` : "Private profile locked"}</span>
        </div>
        <div className="net-node-meta muted">
          {rogueBlocked > 0 ? `${rogueBlocked} rogue request(s) blocked` : "Exact-sentence consent firewall"}
        </div>
      </div>

      <div className="net-links" aria-hidden="true">
        <span className="net-arrow">⇄</span>
      </div>

      <div className="net-desks">
        {nodes.map((n) => {
          const tel = deskTelemetry?.[n.key] || null;
          const pending = Boolean(cardByType(n.key));
          const status = pending ? "awaiting" : tel?.status || "standby";
          return (
            <div key={n.key} className={`net-node net-node-${status}`}>
              <div className="net-node-top">
                <span className="net-node-title">
                  <span className={`net-dot net-dot-${status}`} aria-hidden="true" />
                  <strong>{n.name}</strong>
                </span>
                <Badge variant={statusVariant(status)}>{statusLabel(status)}</Badge>
              </div>
              <div className="net-node-meta muted">{n.role}</div>
              <div className="net-node-foot tabular">
                <span className="net-host">{hostOf(n.data?.origin) || "offline"}</span>
                {typeof tel?.latencyMs === "number" && (
                  <span className="net-latency">{`${tel.latencyMs} ms`}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
