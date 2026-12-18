// The hub's actions. agent-manifest.json loads this module through "actions.module", and the
// runtime calls registerActions. The name and the effect of each action come from core's
// effects.js (ACTION_EFFECTS), so the registered effect cannot drift from the table.
import { effectOf } from "./lib/effects.js";
import { approvals, session } from "./hub-session.js";

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };
const PLAN_INPUT = {
  type: "object",
  properties: {
    situation: { type: "string", maxLength: 600, description: "What the household is facing, in the visitor's words." },
  },
  required: ["situation"],
  additionalProperties: false,
};
const CHECKIN_INPUT = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["leaving", "arrived", "staying", "need_help"], description: "The household's status." },
    etaMinutes: { type: "integer", minimum: 0, maximum: 1440, description: "Minutes until arrival, if leaving." },
  },
  required: ["status"],
  additionalProperties: false,
};

/**
 * One action definition. Its effect is read from the core table, never written here.
 * @param {string} name
 * @param {string} description
 * @param {object} inputSchema
 * @param {string[]} reads  sly_data keys the action reads from the desks
 * @param {(args: any, context: any) => any} run
 */
function define(name, description, inputSchema, reads, run) {
  return {
    name,
    description,
    effect: effectOf(name),
    availability: "local-only",
    callerOrigins: [],
    inputSchema,
    slyData: { reads, writes: [] },
    execute: run,
  };
}

/**
 * Run an irreversible action with the runtime's confirmation already given.
 * @param {() => Promise<any>} run
 */
async function confirmedByRuntime(run) {
  approvals.runtime = true;
  try {
    return await run();
  } finally {
    approvals.runtime = false;
  }
}

/**
 * The desk facts the runtime passed up for this turn. Only the keys that arrived.
 * @param {any} context
 */
function factsFrom(context) {
  const all = (context && context.slyData) || {};
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of ["hazard_facts", "shelter_facts", "care_facts"]) {
    if (all[key] !== undefined) out[key] = all[key];
  }
  return out;
}

/**
 * Register the hub's actions with the runtime.
 * @param {{register: (definition: object) => void}} actions
 */
export function registerActions(actions) {
  actions.register(define("get_disclosure_view",
    "Give the exact request sentence for each desk, built from the household profile on this device. The sentences list only what a desk may receive. Use each sentence exactly.",
    NO_INPUT, [], () => session().actions.get_disclosure_view()));

  actions.register(define("compose_plan",
    "Build the household's plan from the desk answers received in this turn, for the situation given.",
    PLAN_INPUT, ["hazard_facts", "shelter_facts", "care_facts"],
    (args, context) => session().actions.compose_plan({ situation: String(args && args.situation ? args.situation : ""), slyFacts: factsFrom(context) })));

  actions.register(define("save_plan",
    "Keep the current plan in this browser.",
    NO_INPUT, [], () => session().actions.save_plan()));

  actions.register(define("record_consent_receipt",
    "Show the consent receipts recorded in this browser. Receipts are written by the consent gate, not by a model.",
    NO_INPUT, [], () => ({ ok: true, receipts: session().gate.receipts() })));

  actions.register(define("export_plan_pack",
    "Save the plan as a printable page and an offline file. The file holds household details, so the visitor confirms first.",
    NO_INPUT, [], () => confirmedByRuntime(() => session().actions.export_plan_pack())));

  actions.register(define("prepare_checkin_dispatch",
    "Prepare a short check-in message for the visitor to send from their own phone or email. Nothing is sent by Lantern.",
    CHECKIN_INPUT, [], (args) => confirmedByRuntime(() => session().actions.prepare_checkin_dispatch({ status: args.status, etaMinutes: args.etaMinutes }))));
}
