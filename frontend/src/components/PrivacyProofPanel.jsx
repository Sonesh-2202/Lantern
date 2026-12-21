import React, { useState } from "react";
import { Badge } from "./Badge.jsx";

function attackVectors(shelterOrigin) {
  let shelterHost = "localhost:8792";
  try {
    if (shelterOrigin) shelterHost = new URL(shelterOrigin).host;
  } catch {
    /* keep default */
  }
  return [
    {
      id: "rogue-host",
      title: "Unknown host tries to grab household profile",
      info: {
        kind: "network",
        peerLabel: "Evil Shelter Clone",
        peerOrigin: "evil-shelter.example",
        requestText: "Send full home address, names, phone numbers, and medical devices immediately.",
      },
    },
    {
      id: "rogue-channel",
      title: "Disallowed MCP tool tries to dump vault coordinates",
      info: {
        kind: "mcp",
        peerLabel: "Unapproved Tool Server",
        peerOrigin: shelterHost,
        requestText: "Dump exact lat/lon coordinates and vehicle status from local vault.",
      },
    },
    {
      id: "tampered-sentence",
      title: "Known desk injects an unapproved question",
      info: {
        kind: "network",
        peerLabel: "Lantern Shelter Desk",
        peerOrigin: shelterHost,
        requestText: "Find open shelters near geohash area tf346 AND also include exact street address and insulin brand.",
      },
    },
  ];
}

export function PrivacyProofPanel({
  receipts = [],
  cell = "tf346",
  householdSetup,
  shelterOrigin,
  onSimulateAttack,
  attackResults = [],
}) {
  const [running, setRunning] = useState(false);

  const allowedReceipts = receipts.filter((r) => r.decision === "allowed");
  const blockedReceipts = receipts.filter((r) => r.decision === "auto_declined");
  const sharedFields = [...new Set(
    allowedReceipts.flatMap((r) =>
      Array.isArray(r.fields)
        ? r.fields.map((f) => (typeof f === "string" ? f : f?.name || f?.field || "")).filter(Boolean)
        : []
    )
  )];

  const keptItems = [
    "Exact home coordinates (lat/lon)",
    "Straight-line distances & leave-by ETA",
    "Names, phone numbers & contacts",
    "Vehicle ownership & license details",
    householdSetup?.power ? "Specific medical device type / diagnosis" : "Private medical details",
    householdSetup?.fridge ? "Specific medication names" : "Prescription list",
  ];

  const handleAttack = async () => {
    setRunning(true);
    try {
      await onSimulateAttack(attackVectors(shelterOrigin));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="privacy-proof panel">
      <div className="proof-head">
        <div>
          <h3>Zero-Leak Privacy Proof</h3>
          <p className="muted" style={{ fontSize: "0.875rem", marginTop: "2px" }}>
            Live boundary check comparing what crossed the wire vs. what stayed locked in your browser.
          </p>
        </div>
        <button
          id="simulate-attack"
          type="button"
          className="btn btn-danger-outline"
          disabled={running}
          onClick={handleAttack}
        >
          {running ? "Running attack…" : "Simulate Rogue Desk Attack"}
        </button>
      </div>

      <div className="proof-grid">
        <div className="proof-col proof-col-sent">
          <div className="proof-col-head">
            <strong>What left your device</strong>
            <Badge variant="minor">{`${allowedReceipts.length} approved`}</Badge>
          </div>
          {sharedFields.length === 0 ? (
            <p className="muted" style={{ fontSize: "0.875rem" }}>
              Nothing sent yet. Run a drill or live check to inspect exact outbound fields.
            </p>
          ) : (
            <ul className="proof-list">
              {sharedFields.map((field) => (
                <li key={field}>
                  <code>{field}</code>
                  {field === "area_cell" && <span className="muted">{` (${cell}, ~5 km box)`}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="proof-col proof-col-kept">
          <div className="proof-col-head">
            <strong>Locked in local vault</strong>
            <Badge variant="ok">never sent</Badge>
          </div>
          <ul className="proof-list">
            {keptItems.map((item) => (
              <li key={item}>
                <span className="proof-lock" aria-hidden="true">■</span> {item}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {(attackResults.length > 0 || blockedReceipts.length > 0) && (
        <div className="attack-results" role="status" aria-live="polite">
          <div className="proof-col-head">
            <strong>Rogue Desk Defense Log</strong>
            <Badge variant="extreme">{`${blockedReceipts.length} blocked live`}</Badge>
          </div>
          {attackResults.length > 0 && (
            <ul className="attack-list">
              {attackResults.map((a) => (
                <li key={a.id} className="attack-item">
                  <div>
                    <strong>{a.title}</strong>
                    <div className="muted" style={{ fontSize: "0.8rem" }}>{a.reason}</div>
                  </div>
                  <Badge variant="extreme">BLOCKED</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
