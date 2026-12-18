// Test fixture: the hub's one local action. It reads the desk's private values from
// sly_data and returns a summary. The model sees only the summary, never the facts.
/**
 * Register the hub's local action with the runtime.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "compose_hazard_summary",
    description: "Summarise the hazard alerts a desk sent back.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    slyData: { reads: ["hazard_facts", "desk_note"], writes: [] },
    execute: (args, context) => {
      const facts = context.slyData && context.slyData.hazard_facts;
      return {
        ok: true,
        alertCount: facts && Array.isArray(facts.alerts) ? facts.alerts.length : -1,
        hasDeskNote: !!(context.slyData && context.slyData.desk_note !== undefined),
      };
    },
  });
}
