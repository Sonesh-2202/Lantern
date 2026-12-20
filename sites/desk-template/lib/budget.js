// budget.js: the turn budget of the hub, and the choice of desk calls for the first plan.
//
// One visitor message may use at most 90 s of model time, 24 agent calls and 4 desk calls.
// The first plan uses at most 3 desk calls. The 4th stays in reserve for one mid-crisis
// re-check. The runtime enforces the partner-call limit (1 per desk per message); these
// numbers are the hub's own targets and are documented in docs/ARCHITECTURE.md.

import { deskCalls } from "./classify.js";

export const TURN_BUDGET = Object.freeze({
  seconds: 90,
  agentCalls: 24,
  deskCalls: 4,
  firstPlanDeskCalls: 3,
  reservedRecheckCalls: 1,
});

/** Which desk calls go first when there are more than the first plan may use. */
export const DESK_PRIORITY = Object.freeze(["hazard", "shelter", "care", "sensor"]);

/**
 * The desk calls for the first plan, in priority order, and the ones held back.
 * Hazard checks always come first: official alerts are the source of truth. A sensor call
 * is held back first, because no sensor desk is live yet.
 * @param {import("./classify.js").Triage} triage
 * @returns {{now: {destinationType: string, capability: string}[], deferred: {destinationType: string, capability: string}[], reserved: number}}
 */
export function chooseFirstPlanDesks(triage, budget = TURN_BUDGET) {
  const firstLimit = Math.max(0, budget.firstPlanDeskCalls);
  const calls = deskCalls(triage)
    .slice()
    .sort((a, b) => DESK_PRIORITY.indexOf(a.destinationType) - DESK_PRIORITY.indexOf(b.destinationType));
  const now = calls.slice(0, firstLimit);
  const deferred = calls.slice(firstLimit);
  return { now, deferred, reserved: Math.max(0, budget.deskCalls - now.length) };
}

/**
 * Whether one more desk call may run in this turn. The reserved call is for a re-check.
 * @param {number} deskCallsUsed
 * @param {typeof TURN_BUDGET} [budget]
 */
export function mayCallDesk(deskCallsUsed, budget = TURN_BUDGET) {
  return deskCallsUsed < budget.deskCalls;
}
