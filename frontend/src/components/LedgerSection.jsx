import React from "react";
import { Badge } from "./Badge.jsx";

export function LedgerSection({ receipts, t }) {
  return (
    <section id="ledger" className="section" aria-labelledby="ledger-heading">
      <div className="wrap">
        <div className="section-head">
          <h2 id="ledger-heading">{t("ledger.heading")}</h2>
          <p className="muted">{t("ledger.lead")}</p>
        </div>

        {receipts.length === 0 ? (
          <div className="panel">
            <p className="muted">{t("ledger.empty")}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>{t("ledger.col.time")}</th>
                  <th>{t("ledger.col.desk")}</th>
                  <th>{t("ledger.col.decision")}</th>
                  <th>{t("ledger.col.sentence")}</th>
                  <th>{t("ledger.col.fields")}</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((r, idx) => {
                  const rawTime = r.at || r.timestamp || r.decidedAt || r.createdAt;
                  const when = rawTime
                    ? new Date(rawTime).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
                    : "—";
                  const variant =
                    r.decision === "allowed" ? "ok" : r.decision === "auto_declined" ? "extreme" : "severe";
                  const sharedLabels = Array.isArray(r.fields)
                    ? r.fields.map((f) => (typeof f === "string" ? f : f?.name || f?.field || "")).filter(Boolean)
                    : [];
                  const keptCount = Array.isArray(r.withheld) ? r.withheld.length : 0;
                  return (
                    <tr key={`${rawTime || idx}-${idx}`}>
                      <td className="tabular">{when}</td>
                      <td>
                        <strong>{r.destinationLabel || "(unknown)"}</strong>
                        <div className="muted" style={{ fontSize: "0.8rem" }}>{r.destinationOrigin || ""}</div>
                      </td>
                      <td>
                        <Badge variant={variant}>{r.decision}</Badge>
                      </td>
                      <td>{r.exactSentence ? `“${r.exactSentence}”` : r.reason || "—"}</td>
                      <td style={{ fontSize: "0.82rem" }}>
                        {sharedLabels.length > 0 && (
                          <div>
                            <strong>Shared: </strong>
                            {sharedLabels.join(", ")}
                          </div>
                        )}
                        {keptCount > 0 && (
                          <div className="muted">
                            <strong>Kept: </strong>
                            {`${keptCount} field(s)`}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
