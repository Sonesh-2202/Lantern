// Shared fixtures for the hub transcripts (tests/leak, tests/hub). Desk answers are recorded
// fixtures read through the same readers the hub uses; the live desks are not called here. The
// household is a synthetic profile whose canary values the leak test looks for.
import { createSession, geohashEncode, drillFacts } from "../../packages/core/src/index.js";
import { richHousehold } from "../../packages/core/test/helpers.mjs";
import { NOW, hazardFacts, shelterFacts, careFacts, register } from "../../packages/core/test/scenario.mjs";

/** Strings that must never leave the vault through a desk request, a model context or a receipt. */
export const CANARIES = ["CANARY", "98400", "mei@example", "13.0827", "80.2707", "Grandma"];

export const DESKS = {
  hazard: { origin: "http://localhost:8790", label: "Hazard desk" },
  shelter: { origin: "http://localhost:8792", label: "Shelter desk" },
  care: { origin: "http://localhost:8793", label: "Care desk" },
};

export const CHENNAI_REGION = { timeZone: "Asia/Kolkata", emergencyNumber: "112" };
export const FLOOD_POWER = "Water is rising in our street and the power is out";
export const CELL = geohashEncode(13.08271, 80.27073, 5);

/**
 * A recorded transport: every call is logged, and the answer is a recorded desk body.
 * @param {{hazardBody?: any, shelterBody?: any, careBody?: any, agentCalls?: number, log?: any[]}} [opt]
 */
export function recordedTransport(opt = {}) {
  const log = opt.log || [];
  const bodies = {
    hazard: opt.hazardBody ?? hazardFacts().facts,
    shelter: opt.shelterBody ?? shelterFacts().facts,
    care: opt.careBody ?? careFacts().facts,
  };
  /** @param {any} call */
  const send = async (call) => {
    log.push({ desk: call.desk.type, origin: call.desk.origin, request: call.request, sentence: call.plan.sentence });
    return { ok: true, body: bodies[/** @type {keyof typeof bodies} */ (call.desk.type)], agentCalls: opt.agentCalls ?? 0 };
  };
  return { log, send };
}

/**
 * A session for one household, with the recorded transport and an ask callback.
 * @param {{transport?: any, ask?: any, confirm?: any, drill?: string | null, household?: any, now?: () => number, requestedMode?: any}} [opt]
 */
export function makeSession(opt = {}) {
  const t = opt.transport || recordedTransport();
  const s = createSession({
    household: opt.household || richHousehold(),
    desks: DESKS,
    transport: t.send,
    ask: opt.ask || (async () => "allow"),
    confirm: opt.confirm,
    now: opt.now || (() => NOW),
    register: register(),
    region: CHENNAI_REGION,
    drill: opt.drill ?? null,
    requestedMode: opt.requestedMode,
  });
  if (!s.ok) throw new Error(JSON.stringify(s.errors));
  return { session: s, log: t.log };
}

/** The drill hazard body for a scenario, in the desk's shape. */
export function drillBody(scenario) {
  return drillFacts({ scenario, cell: CELL, now: NOW });
}
