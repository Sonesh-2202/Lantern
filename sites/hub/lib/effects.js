// effects.js: the effect of every action a desk or the hub offers. The runtime asks the
// visitor before an "irreversible" action only, so an action that sends data out of the
// device or contacts a person must be irreversible. Reads and local writes run without
// a dialog.
//
// tests/effects.test.mjs checks that each desk registers exactly these effects.

/** @type {Readonly<Record<string, "read" | "write" | "irreversible">>} */
export const ACTION_EFFECTS = Object.freeze({
  // Desks: reads, shared with a hub through the bridge.
  get_active_alerts: "read",
  find_shelters: "read",
  get_shelter: "read",
  find_care: "read",
  get_care: "read",
  // Desks: writes, on the desk's own page only, after the visitor confirms.
  request_shelter_hold: "irreversible",
  report_field_update: "irreversible",
  // Hub (built in Phase 4). Household data stays in this browser until the export or the
  // check-in, which are irreversible.
  get_disclosure_view: "read",
  compose_plan: "write",
  save_plan: "write",
  record_consent_receipt: "write",
  export_plan_pack: "irreversible",
  prepare_checkin_dispatch: "irreversible",
});

/**
 * Actions that send data out of the device or contact a person. Each must be irreversible.
 */
export const OUTBOUND_ACTIONS = Object.freeze([
  "request_shelter_hold",
  "report_field_update",
  "export_plan_pack",
  "prepare_checkin_dispatch",
]);

/**
 * @param {string} name
 * @returns {"read" | "write" | "irreversible" | null} null for an unknown action.
 */
export function effectOf(name) {
  return Object.prototype.hasOwnProperty.call(ACTION_EFFECTS, name) ? ACTION_EFFECTS[name] : null;
}
