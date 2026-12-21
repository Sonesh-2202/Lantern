import React, { useMemo, useState } from "react";
import { Badge } from "./Badge.jsx";

function stripTagPrefix(name = "") {
  return String(name).replace(/^(DEMO DATA|DRILL DATA|DRILL):\s*/i, "").trim();
}

const REGION_HELPLINES = {
  chennai: [
    { label: "National Emergency", number: "112", note: "Police · Fire · Ambulance" },
    { label: "Ambulance / Medical", number: "108", note: "24×7 emergency medical" },
    { label: "TN Disaster Control", number: "1070", note: "State flood/cyclone desk" },
    { label: "Fire & Rescue", number: "101", note: "Water rescue & evacuation" },
  ],
  houston: [
    { label: "Emergency", number: "911", note: "Police · Fire · EMS" },
    { label: "City Info / Non-Emergency", number: "311", note: "Shelters & road closures" },
    { label: "Disaster Distress", number: "1-800-985-5990", note: "24×7 crisis helpline" },
  ],
  cologne: [
    { label: "European Emergency", number: "112", note: "Fire · Ambulance · Rescue" },
    { label: "Medical On-Call", number: "116117", note: "Urgent non-life-threatening care" },
    { label: "Police", number: "110", note: "Immediate safety" },
  ],
};

export function ActionHub({ plan, locationPreset, householdSetup, cell }) {
  const [includeDest, setIncludeDest] = useState(true);
  const [includeNeeds, setIncludeNeeds] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [reportType, setReportType] = useState("road_blocked");
  const [reportNote, setReportNote] = useState("");
  const [reportSent, setReportSent] = useState("");

  const helplines =
    REGION_HELPLINES[locationPreset?.id] || [
      { label: "Emergency", number: plan?.emergencyNumber || "112", note: "Local emergency service" },
    ];

  const primaryNumber = helplines[0]?.number || "112";
  const destName = plan?.destination ? stripTagPrefix(plan.destination.name) : null;
  const distText =
    typeof plan?.destination?.distanceKm === "number" ? `${plan.destination.distanceKm.toFixed(1)} km away` : null;

  const callScript = useMemo(() => {
    const parts = [
      `Location zone: geohash ${cell || "unknown"} (replace with exact street address when speaking).`,
      `Party: ${householdSetup?.people || 1} person(s)${householdSetup?.pets > 0 ? `, ${householdSetup.pets} pet(s)` : ""}.`,
    ];
    if (householdSetup?.mobility && householdSetup.mobility !== "full") {
      parts.push(`Mobility: ${householdSetup.mobility === "wheelchair" ? "wheelchair access needed" : "limited mobility"}.`);
    }
    if (householdSetup?.power) parts.push("Power: mains power needed for medical device.");
    if (householdSetup?.fridge) parts.push("Medical: refrigerated medication on hand.");
    if (destName) parts.push(`Nearest matched shelter: ${destName}${distText ? ` (${distText})` : ""}.`);
    return parts.join(" ");
  }, [cell, destName, distText, householdSetup]);

  const checkInMessage = useMemo(() => {
    const lines = ["Checking in — our household is following our emergency plan."];
    if (includeDest && destName) {
      lines.push(`Heading toward: ${destName}${distText ? ` (${distText})` : ""}.`);
    }
    if (includeNeeds) {
      const needs = [];
      if (householdSetup?.power) needs.push("backup power");
      if (householdSetup?.mobility === "wheelchair") needs.push("step-free access");
      if (needs.length) lines.push(`Needs: ${needs.join(", ")}.`);
    }
    lines.push("Sent privately from Lantern (no live tracking link).");
    return lines.join(" ");
  }, [destName, distText, householdSetup, includeDest, includeNeeds]);

  const copyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(""), 2000);
    } catch {
      setCopiedKey("");
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Lantern check-in", text: checkInMessage });
        return;
      } catch {
        /* fallback to copy */
      }
    }
    copyText("checkin", checkInMessage);
  };

  const handleFieldReport = (e) => {
    e.preventDefault();
    const label = reportType === "road_blocked" ? "Blocked road" : reportType === "shelter_full" ? "Shelter full" : "Flooding report";
    setReportSent(`Staged locally for ${cell || "area"}: ${label}${reportNote ? ` — "${reportNote.slice(0, 80)}"` : ""}. (Preview only — zero data sent without consent.)`);
    setReportNote("");
  };

  return (
    <div className="action-hub panel">
      <div className="proof-head">
        <div>
          <h3>Crisis Action Tools</h3>
          <p className="muted" style={{ fontSize: "0.875rem", marginTop: "2px" }}>
            Direct actions an emergency agent should actually give you — zero cloud tracking.
          </p>
        </div>
        <Badge variant="ok">{locationPreset?.name || "Active region"}</Badge>
      </div>

      <div className="action-grid">
        {/* Emergency Helplines + Call Script */}
        <div className="action-card">
          <h4>Emergency Helplines</h4>
          <div className="helpline-list">
            {helplines.map((h) => (
              <a
                key={h.number}
                className="helpline-row"
                href={`tel:${h.number.replace(/[^0-9+]/g, "")}`}
              >
                <div>
                  <strong>{h.label}</strong>
                  <div className="muted" style={{ fontSize: "0.78rem" }}>{h.note}</div>
                </div>
                <span className="helpline-num tabular">{h.number}</span>
              </a>
            ))}
          </div>

          <div className="script-box">
            <div className="script-head">
              <strong>Minimal Call Script</strong>
              <button
                type="button"
                className="btn btn-quiet btn-xs"
                onClick={() => copyText("script", callScript)}
              >
                {copiedKey === "script" ? "Copied ✓" : "Copy script"}
              </button>
            </div>
            <p className="script-text">{callScript}</p>
          </div>
          <a className="btn btn-primary" href={`tel:${primaryNumber.replace(/[^0-9+]/g, "")}`}>
            {`Call ${primaryNumber} now`}
          </a>
        </div>

        {/* Safe Check-In + Field Report */}
        <div className="action-card">
          <h4>Family Safe Check-In</h4>
          <div className="toggle-row">
            <label className="check-row">
              <input type="checkbox" checked={includeDest} onChange={(e) => setIncludeDest(e.target.checked)} />
              <span>Include matched shelter</span>
            </label>
            <label className="check-row">
              <input type="checkbox" checked={includeNeeds} onChange={(e) => setIncludeNeeds(e.target.checked)} />
              <span>Include power/access needs</span>
            </label>
          </div>
          <textarea
            className="checkin-preview"
            aria-label="Check-in message preview"
            readOnly
            value={checkInMessage}
            rows={3}
          />
          <div className="btn-row">
            <button type="button" className="btn btn-secondary" onClick={handleShare}>
              {copiedKey === "checkin" ? "Copied ✓" : "Share / Copy"}
            </button>
            <a className="btn btn-quiet" href={`sms:?&body=${encodeURIComponent(checkInMessage)}`}>
              Open SMS
            </a>
          </div>

          <form className="report-box" onSubmit={handleFieldReport}>
            <strong>Report a Live Hazard / Full Shelter</strong>
            <div className="inline-fields" style={{ marginTop: "6px" }}>
              <select
                aria-label="Field report type"
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
              >
                <option value="road_blocked">Road blocked</option>
                <option value="shelter_full">Shelter full</option>
                <option value="water_rising">Water rising</option>
              </select>
              <input
                type="text"
                placeholder="Short note (optional)"
                value={reportNote}
                onChange={(e) => setReportNote(e.target.value)}
                maxLength={100}
              />
            </div>
            <div className="btn-row" style={{ marginTop: "6px" }}>
              <button type="submit" className="btn btn-quiet btn-xs">Stage report</button>
              {reportSent && <span className="muted" style={{ fontSize: "0.78rem" }} role="status">{reportSent}</span>}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
