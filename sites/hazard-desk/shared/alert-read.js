// The desk's one read. Its page and its bridge both use this definition, so a hub and a
// visitor on the desk's page get the same facts. The caller gives an area as a geohash cell
// (4 to 6 characters, about 40 km down to 1 km). A precise place never reaches the desk.

const CELL = /^[0-9b-hjkmnp-z]{4,6}$/;

/**
 * Describe the read for one surface.
 *
 * :param options: availability ("local-only" on the page, "bridge" for hubs) and the
 *   callerOrigins that may call it.
 * :return: The action definition for actions.register().
 */
export function alertReadDefinition({ availability, callerOrigins }) {
  return {
    name: "get_active_alerts",
    description: "Read the official hazard alerts for one area, given as a geohash cell of 4 to 6 characters, such as gcpuv. Returns the alerts, the sources that cover the area, and any feed that could not be read.",
    effect: "read",
    availability,
    callerOrigins,
    inputSchema: {
      type: "object",
      properties: {
        cell: { type: "string", description: "Geohash of the area, 4 to 6 characters." },
      },
      required: ["cell"],
      additionalProperties: false,
    },
    slyData: { reads: [], writes: ["hazard_facts"] },
    execute: readAlerts,
  };
}

/**
 * Fetch the desk's feed for one cell.
 *
 * :param args: {cell}.
 * :return: A short result for the model, and hazard_facts as private context (sly_data).
 */
async function readAlerts(args) {
  const cell = String(args && args.cell ? args.cell : "");
  if (!CELL.test(cell)) {
    return { ok: false, reason: "The area must be a geohash of 4 to 6 characters, such as gcpuv." };
  }
  let facts;
  try {
    // ../api/alerts is /api/alerts on the desk's origin: the bridge frame runs on that origin.
    const response = await fetch(new URL(`../api/alerts?cell=${cell}`, import.meta.url).href, {
      headers: { accept: "application/json" },
      credentials: "omit",
    });
    if (!response.ok) {
      return { ok: false, reason: `The alerts service answered ${response.status}.` };
    }
    facts = await response.json();
  } catch {
    return { ok: false, reason: "The alerts service could not be reached." };
  }
  const alerts = Array.isArray(facts.alerts) ? facts.alerts : [];
  return {
    ok: true,
    alertCount: alerts.length,
    coverage: facts.coverage ? facts.coverage.status : "none",
    coverageNote: facts.coverage ? facts.coverage.note : null,
    errors: Array.isArray(facts.errors) ? facts.errors.map((e) => e.source) : [],
    alerts: alerts.map((a) => ({
      event: a.event,
      severity: a.severity,
      urgency: a.urgency,
      status: a.status,
      sender: a.senderName,
    })),
    sly_data: { hazard_facts: facts },
  };
}
