// The hub's actions. agent-manifest.json loads this module through "actions.module", and the
// runtime calls registerActions. The name and the effect of each action come from core's
// effects.js (ACTION_EFFECTS), so the registered effect cannot drift from the table.
import { effectOf } from "./lib/effects.js";
import { approvals, notifyPlan, session } from "./hub-session.js";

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
 * The flag is consumed synchronously inside session.confirm before any await.
 * @param {() => Promise<any>} run
 */
async function confirmedByRuntime(run) {
  approvals.runtime = true;
  let promise;
  try {
    promise = run();
  } finally {
    approvals.runtime = false;
  }
  return await promise;
}

/**
 * Redact plan text and exact local distances (computed from precise home coordinates) and raw PII
 * before returning a tool result back to the LLM provider. Plan text with local distances is
 * rendered only in the page by the hub.
 * @param {any} out
 */
export function safeComposeResult(out) {
  if (!out || !out.ok) return out;
  const p = out.plan;
  return {
    ok: true,
    renderedLocally: true,
    note: "The plan (including local distances computed on this device) is rendered directly on the hub page. Do not invent, repeat or estimate distances.",
    accepted: out.accepted,
    refused: out.refused,
    planSummary: p ? {
      createdAt: p.createdAt,
      drill: p.drill,
      includesDemoData: p.includesDemoData,
      includesDrillData: p.includesDrillData,
      emergencyNumber: p.emergencyNumber,
      destination: p.destination ? { id: p.destination.id, name: p.destination.name } : null,
      warningCodes: (p.warnings || []).map((/** @type {any} */ w) => w.code),
      stepCodes: (p.steps || []).map((/** @type {any} */ s) => s.code),
      confidence: p.confidence?.level || "low",
    } : null,
  };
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
    "Build the household's plan from the desk answers received in this turn, for the situation given. The rendered plan with local distances is shown directly on the page and never returned to the model.",
    PLAN_INPUT, ["hazard_facts", "shelter_facts", "care_facts"],
    async (args, context) => {
      const out = await session().actions.compose_plan({ situation: String(args && args.situation ? args.situation : ""), slyFacts: factsFrom(context) });
      if (out && out.ok && typeof out.text === "string") notifyPlan(out.text, out.plan);
      return safeComposeResult(out);
    }));

  actions.register(define("save_plan",
    "Keep the current plan in this browser.",
    NO_INPUT, [], () => session().actions.save_plan()));

  actions.register(define("record_consent_receipt",
    "Return the number of consent receipts recorded in this browser. Receipts are written by the consent gate, not by a model.",
    NO_INPUT, [], () => session().actions.record_consent_receipt()));

  actions.register(define("export_plan_pack",
    "Prepare the plan pack on this device. Household details and contacts stay in this browser and are never returned to the model.",
    NO_INPUT, [], async () => {
      const out = await confirmedByRuntime(() => session().actions.export_plan_pack());
      if (!out || !out.ok) return { ok: false, reason: out?.reason || "Not exported." };
      return { ok: true, prepared: true, note: "Plan pack prepared locally on this device. Use the Save button to download the HTML/JSON files." };
    }));

  actions.register(define("prepare_checkin_dispatch",
    "Prepare a short check-in message locally on this device. Contact numbers and email addresses are never returned to the model.",
    CHECKIN_INPUT, [], async (args) => {
      const out = await confirmedByRuntime(() => session().actions.prepare_checkin_dispatch({ status: args.status, etaMinutes: args.etaMinutes }));
      if (!out || !out.ok) return { ok: false, reason: out?.reason || "Not prepared." };
      return { ok: true, prepared: true, contactsReady: Array.isArray(out.payloads) ? out.payloads.length : 0, skipped: Array.isArray(out.skipped) ? out.skipped.length : 0, note: "Check-in links prepared locally. Nothing was sent by Lantern." };
    }));
}
