// Test fixture: the desk's one shared read, served by its bridge to the hub's origin.
// Its result carries two private values as sly_data. hazard_facts may go upstream to a hub
// that allows it. desk_note is not in the desk's allow.to_upstream, so no hub receives it.
const FACTS = {
  v: 1,
  cell: null,
  alerts: [{ id: "FIXTURE-ALERT-1", event: "Flood Warning (fixture)", severity: "Severe", internalRef: "HF-PRIVATE-7731" }],
};
/**
 * Register the desk's shared read with the runtime.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "get_active_alerts",
    description: "Read this desk's active hazard alerts.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["http://localhost:8092"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    slyData: { reads: [], writes: ["hazard_facts", "desk_note"] },
    execute: () => ({
      ok: true,
      count: FACTS.alerts.length,
      sly_data: { hazard_facts: structuredClone(FACTS), desk_note: "DESK-NOTE-SECRET" },
    }),
  });
}
