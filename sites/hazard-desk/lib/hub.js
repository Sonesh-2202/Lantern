// hub.js: the hub's vault, mode switch, coordinator and hub actions. Pure: the browser runtime
// (or a test) supplies the transport that calls a desk, and the visitor's answers.
//
// The rules this file enforces:
//   - Model-blind vault. The household lives in a closure. The vault exposes methods only, and
//     no object that reaches a model holds a household value. Data leaves only as a sentence from
//     planDisclosure, after the consent gate has allowed that exact sentence for that desk.
//   - Coordinator. It calls the desks directly (no scout agents), in the budget order of
//     chooseFirstPlanDesks, and stops at each limit in TURN_BUDGET: desk calls, agent calls and the
//     time budget. A limit is reported with the facts it left unchecked, never as "no danger".
//   - Desk facts are untrusted. They are read with readHazardFacts, readShelterFacts and
//     readCareFacts. Drill facts are read only when drill is set.
//   - Irreversible hub actions (export, check-in) need the visitor's confirmation first.

import { planDisclosure } from "./disclosure.js";
import { createConsentGate } from "./consent.js";
import { classifySituation } from "./classify.js";
import { chooseFirstPlanDesks, mayCallDesk, TURN_BUDGET } from "./budget.js";
import { readHazardFacts, readShelterFacts, readCareFacts } from "./facts.js";
import { buildPlan, templateText } from "./plan.js";
import { validateHousehold, functionalSummary } from "./household.js";
import { chooseText } from "./verify.js";
import { planPackFiles } from "./pack.js";
import { prepareCheckin } from "./dispatch.js";
import { geohashEncode } from "./geo.js";

export const HUB_MODES = Object.freeze(["byok", "demo_proxy", "deterministic"]);

/** The intent the coordinator sends for each desk type. */
const INTENT = Object.freeze({
  hazard: { capability: "hazard_check" },
  shelter: { capability: "shelter_match" },
  care: { capability: "care_find" },
});

/**
 * The mode the hub actually runs in, with the reason when it differs from the one asked for.
 * demo_proxy is a stub until Phase 5; without a live proxy the hub falls back to deterministic.
 * @param {{requested: unknown, hasKey?: boolean, proxyLive?: boolean}} input
 * @returns {{mode: "byok" | "demo_proxy" | "deterministic", requested: unknown, reason: string | null}}
 */
export function resolveMode({ requested, hasKey = false, proxyLive = false }) {
  const want = HUB_MODES.includes(/** @type {string} */ (requested)) ? /** @type {"byok" | "demo_proxy" | "deterministic"} */ (requested) : "deterministic";
  if (want === "byok" && !hasKey) return { mode: "deterministic", requested, reason: "no key: BYOK needs the visitor's own key" };
  if (want === "demo_proxy" && !proxyLive) return { mode: "deterministic", requested, reason: "demo proxy is not live until Phase 5" };
  return { mode: want, requested, reason: null };
}

/**
 * The vault. The household is kept in a closure, so no property of the returned object holds a
 * household value. The methods are the only way in.
 * @param {unknown} householdInput
 * @returns {{ok: true, vault: Readonly<{disclose: Function, summary: () => any, householdForPlan: () => any, householdForExport: () => any}>} | {ok: false, errors: any[]}}
 */
export function createVault(householdInput) {
  const checked = validateHousehold(householdInput);
  if (!checked.ok) return { ok: false, errors: checked.errors };
  const household = checked.household;
  return {
    ok: true,
    vault: Object.freeze({
      /** The only way data leaves the vault: a disclosure plan for one desk and one capability. */
      disclose: (/** @type {any} */ destination, /** @type {any} */ intent, /** @type {any} */ options) => planDisclosure(household, intent, destination, options),
      /** Counts and functional flags only. */
      summary: () => functionalSummary(household),
      /** For the plan builder. The plan holds no names, contacts or coordinates. */
      householdForPlan: () => structuredClone(household),
      /** For the two actions that the visitor confirms first. */
      householdForExport: () => structuredClone(household),
    }),
  };
}

/**
 * The request a desk receives, built only from the disclosed fields.
 * @param {"hazard" | "shelter" | "care"} type
 * @param {import("./disclosure.js").DisclosurePlan} plan
 * @param {string | null} drill
 * @returns {Record<string, unknown>}
 */
export function requestFor(type, plan, drill) {
  const f = /** @type {Record<string, any>} */ (Object.fromEntries(plan.fields.map((x) => [x.name, x.value])));
  const cell = typeof f.area_cell === "string" ? f.area_cell
    : f.precise_location ? geohashEncode(f.precise_location.lat, f.precise_location.lon, 5) : "";
  if (type === "hazard") return drill ? { cell, drill } : { cell };
  if (type === "shelter") {
    const pets = Object.values(f.pets || {}).reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0);
    return {
      cell, partySize: f.party_size,
      wheelchair: f.access_need === "wheelchair access", stepFree: f.access_need === "step-free access",
      medicalPower: !!f.medical_power, refrigeration: !!f.refrigerated_medication, pets,
    };
  }
  return { cell, kinds: f.care_kinds || [], medicalPower: !!f.medical_power };
}

/**
 * Create one hub session: the vault, the consent gate, the coordinator and the actions.
 *
 * @param {{
 *   household: unknown,
 *   requestedMode?: unknown, hasKey?: boolean, proxyLive?: boolean,
 *   desks: Partial<Record<"hazard" | "shelter" | "care", {origin: string, label: string, link?: string}>>,
 *   transport: (call: {desk: {type: string, origin: string, label: string}, plan: any, request: Record<string, unknown>}) => Promise<{ok: boolean, body?: unknown, agentCalls?: number}>,
 *   ask: (view: any) => Promise<"allow" | "decline"> | "allow" | "decline",
 *   confirm?: (ask: {action: string, summary: string}) => Promise<boolean> | boolean,
 *   now?: () => number,
 *   register?: any[],
 *   region?: {timeZone?: string, emergencyNumber?: string} | null,
 *   grants?: any[],
 *   drill?: string | null,
 *   budget?: typeof TURN_BUDGET,
 * }} options
 */
export function createSession(options) {
  const now = options.now || (() => Date.now()); // default clock; tests and the runtime inject one
  const budget = options.budget || TURN_BUDGET;
  const built = createVault(options.household);
  if (!built.ok) return { ok: false, errors: built.errors };
  const vault = built.vault;
  const mode = resolveMode({ requested: options.requestedMode ?? "deterministic", hasKey: !!options.hasKey, proxyLive: !!options.proxyLive });
  const drill = options.drill ?? null;
  const desks = options.desks || {};
  let inFlightConsents = 0;
  let turnUserMessage = "";
  const wrappedAsk = async (/** @type {any} */ view) => {
    inFlightConsents += 1;
    try {
      return await options.ask(view);
    } finally {
      inFlightConsents = Math.max(0, inFlightConsents - 1);
    }
  };
  const gate = createConsentGate({
    desks: Object.entries(desks).filter(([, d]) => !!d).map(([type, d]) => ({ origin: /** @type {any} */ (d).origin, type, label: /** @type {any} */ (d).label })),
    ask: wrappedAsk,
    now,
    limit: () => partnerLimit(),
  });
  const confirm = options.confirm || (async () => false);
  // The budget is per visitor message (a "turn"), as in the browser runtime: each message gets its
  // own desk calls, agent calls and 90 s. beginTurn() starts the next one.
  let turn = 1;
  let startedAt = now();
  let turnGateStart = 0; // index into the gate's receipts where this turn's partner calls begin
  const ledger = { deskCalls: 0, agentCalls: 0 };
  /** @type {{hazard: any, shelter: any, care: any}} */
  const facts = { hazard: null, shelter: null, care: null };
  /** @type {any} */
  let triage = null;
  /** @type {any} */
  let plan = null;
  /** @type {{source: "template" | "model", problems: string[]}} */
  let wording = { source: "template", problems: [] };
  /** @type {string | null} */
  let limitHit = null;
  /** @type {any[]} */
  const rows = [];
  /** @type {any} */
  let recheckResult = null;
  let phase = "idle";

  /** The first limit reached now, or null. */
  function limit() {
    if (now() - startedAt > budget.seconds * 1000) return `the ${budget.seconds} s time budget is used up`;
    if (ledger.deskCalls >= budget.deskCalls) return `all ${budget.deskCalls} desk calls of this turn are used`;
    if (ledger.agentCalls >= budget.agentCalls) return `all ${budget.agentCalls} agent calls of this turn are used`;
    return null;
  }

  /**
   * One desk call, through the consent gate. Returns the facts it read, or null.
   * @param {{destinationType: string, capability: string}} call
   */
  async function callDesk(call) {
    const type = /** @type {"hazard" | "shelter" | "care"} */ (call.destinationType);
    const desk = desks[type];
    /** @type {any} */
    const row = { turn, desk: type, capability: call.capability, decision: null, sentence: null, fields: [], reason: null, injectionFlags: 0 };
    rows.push(row);
    if (!desk) { row.decision = "not_available"; row.reason = `no ${type} desk is connected`; return null; }
    const stop = limit();
    if (stop) { row.decision = "not_called"; row.reason = stop; return null; }

    const destination = { type, origin: desk.origin };
    const disclosure = vault.disclose(destination, { ...INTENT[type], capability: call.capability }, { grants: options.grants || [] });
    if (!disclosure.ok) { row.decision = "refused_by_policy"; row.reason = disclosure.reason; return null; }
    const expected = gate.expect(disclosure);
    if (!expected.ok) { row.decision = "refused_by_policy"; row.reason = expected.reason; return null; }
    row.sentence = disclosure.sentence;
    row.fields = disclosure.fields.map((/** @type {any} */ f) => ({ name: f.name, text: f.text }));

    // The runtime asks through engine.onConsent. Here the gate is called the same way.
    const peer = new URL(desk.origin);
    const answer = await gate.onConsent({ kind: "network", peerLabel: desk.label, peerOrigin: peer.host, requestText: disclosure.sentence });
    if (answer !== "allow") { row.decision = "declined"; row.reason = "the visitor did not allow this sentence, or the gate refused it"; return null; }

    const again = limit();
    if (again) { row.decision = "not_called"; row.reason = again; return null; }
    if (!mayCallDesk(ledger.deskCalls, budget)) { row.decision = "not_called"; row.reason = `all ${budget.deskCalls} desk calls of this turn are used`; return null; }
    ledger.deskCalls += 1;
    let response;
    try {
      response = await options.transport({ desk: { type, origin: desk.origin, label: desk.label }, plan: disclosure, request: requestFor(type, disclosure, drill) });
    } catch (error) {
      row.decision = "failed"; row.reason = `the ${type} desk could not be reached: ${/** @type {Error} */ (error).message}`;
      return null;
    }
    ledger.agentCalls += Number(response && response.agentCalls) || 0;
    row.decision = "sent";
    if (!response || !response.ok) { row.reason = `the ${type} desk answered with an error`; return null; }
    const read = type === "hazard"
      ? readHazardFacts(response.body, { register: options.register || [], allowDrill: drill !== null })
      : type === "shelter" ? readShelterFacts(response.body, { now: now() }) : readCareFacts(response.body, { now: now() });
    if (!read.ok) { row.reason = read.problems[0]; return null; }
    row.injectionFlags = read.injectionFlags.length;
    return read.facts;
  }

  /**
   * The reason a desk call may not run now, or null. Before the plan is composed, the first
   * plan may use budget.firstPlanDeskCalls. After that, the last call of the budget is the
   * reserved mid-crisis re-check.
   * @returns {string | null}
   */
  function partnerLimit() {
    const allowed = gate.receipts().slice(turnGateStart).filter((r) => r.decision === "allowed").length + inFlightConsents;
    const beforePlan = phase !== "composed" && phase !== "recheck";
    if (beforePlan && allowed >= budget.firstPlanDeskCalls) {
      return `the first plan uses at most ${budget.firstPlanDeskCalls} desk calls; the last one is kept for the mid-crisis re-check`;
    }
    if (allowed >= budget.deskCalls) return `all ${budget.deskCalls} desk calls of this turn are used`;
    return null;
  }

  /**
   * Start the next visitor message. Its desk calls, agent calls and time budget start again, as
   * they do for each message in the browser runtime. The facts and the plan from earlier messages
   * stay in place, so a re-check in this message adds to them. Sentences from the last message
   * that were never sent are dropped.
   * @param {string} [userMessage]
   * @returns {{turn: number}}
   */
  function beginTurn(userMessage = "") {
    turn += 1;
    ledger.deskCalls = 0;
    ledger.agentCalls = 0;
    inFlightConsents = 0;
    startedAt = now();
    turnGateStart = gate.receipts().length;
    turnUserMessage = typeof userMessage === "string" ? userMessage : "";
    gate.clear();
    recheckResult = null;
    phase = "turn_started";
    return { turn };
  }

  /**
   * The exact sentence for each desk, prepared now. Each sentence is single-use: the gate
   * allows the desk call only when the request text is that sentence. A model that is given
   * these sentences has no way to widen one.
   * @returns {{ok: true, requests: any[]}}
   */
  function prepareRequests() {
    gate.clear();
    /** @type {any[]} */
    const requests = [];
    for (const type of /** @type {const} */ (["hazard", "shelter", "care"])) {
      const desk = desks[type];
      if (!desk) { requests.push({ desk: type, decision: "not_available", reason: `no ${type} desk is connected` }); continue; }
      const disclosure = vault.disclose({ type, origin: desk.origin }, { ...INTENT[type] }, { grants: options.grants || [] });
      if (!disclosure.ok) { requests.push({ desk: type, decision: "refused_by_policy", reason: disclosure.reason }); continue; }
      const expected = gate.expect(disclosure);
      if (!expected.ok) { requests.push({ desk: type, decision: "refused_by_policy", reason: expected.reason }); continue; }
      requests.push({
        desk: type, label: desk.label, origin: desk.origin, link: desk.link || null, capability: disclosure.capability,
        sentence: disclosure.sentence,
        fields: disclosure.fields.map((f) => ({ name: f.name, text: f.text })),
        withheld: disclosure.redactions.map((r) => r.field),
      });
    }
    return { ok: true, requests };
  }

  /**
   * Keep the desk facts the browser runtime passed up from the desks (sly_data), after the
   * same checks a direct desk call gets.
   * @param {Record<string, unknown>} slyFacts
   * @returns {{accepted: string[], refused: {desk: string, reason: string}[]}}
   */
  function acceptFacts(slyFacts) {
    /** @type {string[]} */
    const accepted = [];
    /** @type {{desk: string, reason: string}[]} */
    const refused = [];
    const readers = /** @type {const} */ ([
      ["hazard", "hazard_facts", (/** @type {unknown} */ b) => readHazardFacts(b, { register: options.register || [], allowDrill: drill !== null })],
      ["shelter", "shelter_facts", (/** @type {unknown} */ b) => readShelterFacts(b)],
      ["care", "care_facts", (/** @type {unknown} */ b) => readCareFacts(b)],
    ]);
    for (const [type, key, read] of readers) {
      if (!slyFacts || slyFacts[key] === undefined) continue;
      const got = read(slyFacts[key]);
      if (got.ok) {
        facts[type] = got.facts;
        accepted.push(type);
        rows.push({ turn, desk: type, capability: INTENT[type].capability, decision: "received", sentence: null, fields: [], reason: null, injectionFlags: got.injectionFlags.length });
      } else {
        refused.push({ desk: type, reason: got.problems[0] });
        rows.push({ turn, desk: type, capability: INTENT[type].capability, decision: "refused", sentence: null, fields: [], reason: got.problems[0], injectionFlags: 0 });
      }
    }
    return { accepted, refused };
  }

  /**
   * The plan from the facts the runtime passed up, for the model-driven flow.
   * @param {{situation: string, modelText?: string, slyFacts: Record<string, unknown>}} input
   */
  function composeFromFacts({ situation, modelText, slyFacts }) {
    const got = acceptFacts(slyFacts);
    // The model's situation string may add context, never lower the urgency floor set by the visitor's own message.
    const combined = turnUserMessage && situation ? `${turnUserMessage}\n${String(situation)}` : (turnUserMessage || String(situation || ""));
    triage = classifySituation(combined, vault.summary());
    const text = rebuild(modelText);
    return { ok: true, text, plan, accepted: got.accepted, refused: got.refused };
  }

  /** Build the plan from the facts held so far, and choose the wording. */
  function rebuild(/** @type {string | undefined} */ modelText = undefined) {
    phase = "composed";
    plan = buildPlan({
      now: now(), household: vault.householdForPlan(), triage,
      hazards: facts.hazard, shelters: facts.shelter, care: facts.care,
      region: options.region || null, drillMode: drill !== null,
    });
    if (typeof modelText === "string") {
      const chosen = chooseText(modelText, plan, templateText);
      wording = { source: chosen.source, problems: chosen.problems.map((p) => p.kind) };
      return chosen.source === "model" ? chosen.text.trim() : chosen.text;
    }
    wording = { source: "template", problems: [] };
    return templateText(plan);
  }

  /**
   * The first plan. Calls the desks in budget order, then builds the plan.
   * @param {string} situation  What the household typed. For a drill, the drill's situation text.
   * @param {{modelText?: string}} [opts]
   */
  async function firstPlan(situation, opts = {}) {
    phase = "first_plan";
    triage = classifySituation(situation, vault.summary());
    const chosen = chooseFirstPlanDesks(triage, budget);
    // The sensor reading is not part of the first plan. It is fetched on the reserved call of the
    // mid-crisis re-check and in watch refreshes (confirmed by the owner).
    const sensorCalls = chosen.now.filter((c) => c.destinationType === "sensor");
    const firstCalls = chosen.now.filter((c) => c.destinationType !== "sensor");
    for (const call of firstCalls) {
      const got = await callDesk(call);
      if (got) facts[/** @type {"hazard" | "shelter" | "care"} */ (call.destinationType)] = got;
    }
    for (const call of [...sensorCalls, ...chosen.deferred]) {
      rows.push({ turn, desk: call.destinationType, capability: call.capability, decision: "deferred", sentence: null, fields: [], reason: call.destinationType === "sensor" ? "fetched on the mid-crisis re-check and in watch refreshes; no sensor desk is connected yet" : `held back: the first plan uses at most ${budget.firstPlanDeskCalls} desk calls`, injectionFlags: 0 });
    }
    const text = rebuild(opts.modelText);
    return { ok: true, text, plan };
  }

  /** The reserved desk call: a hazard re-check in the middle of a crisis. */
  async function recheck() {
    if (!triage) return { ok: false, reason: "make a first plan before a re-check" };
    phase = "recheck";
    if (!mayCallDesk(ledger.deskCalls, budget)) {
      recheckResult = { ran: false, reason: `all ${budget.deskCalls} desk calls of this turn are used` };
      return recheckResult;
    }
    const got = await callDesk({ destinationType: "hazard", capability: "hazard_check" });
    const row = rows[rows.length - 1];
    if (!got && row && (row.decision === "not_called" || row.decision === "declined" || row.decision === "refused_by_policy")) {
      recheckResult = { ran: false, reason: row.reason };
      return recheckResult;
    }
    if (got) facts.hazard = got;
    rebuild();
    recheckResult = { ran: true, hazardRead: !!got };
    return recheckResult;
  }

  /** What a model would see. Triage terms, the plan's codes and the sentences that left the device. */
  function modelContext() {
    return {
      mode: mode.mode,
      drill: drill ? { label: "DRILL", scenario: drill } : null,
      triage: triage ? { types: triage.types, urgency: triage.urgency, capabilities: triage.capabilities } : null,
      warnings: plan ? plan.warnings.map((/** @type {any} */ w) => w.code) : [],
      steps: plan ? plan.steps.map((/** @type {any} */ s) => s.code) : [],
      sentences: rows.filter((r) => r.decision === "sent").map((r) => r.sentence),
      wording: wording.source,
    };
  }

  /** The state the front end shows. */
  function snapshot() {
    return {
      mode,
      phase,
      drill: drill ? { label: "DRILL", scenario: drill } : null,
      triage: triage ? { types: triage.types, urgency: triage.urgency, lifeThreat: triage.lifeThreat, capabilities: triage.capabilities } : null,
      budget: {
        scope: "visitor message",
        turn,
        seconds: budget.seconds,
        elapsedMs: now() - startedAt,
        deskCallsUsed: ledger.deskCalls,
        deskCallsLimit: budget.deskCalls,
        firstPlanDeskCalls: budget.firstPlanDeskCalls,
        reservedRecheckCalls: budget.reservedRecheckCalls,
        agentCallsUsed: ledger.agentCalls,
        agentCallsLimit: budget.agentCalls,
        stoppedBy: limit(),
      },
      desks: rows.map((r) => ({ ...r, fields: r.fields.map((/** @type {any} */ f) => ({ ...f })) })),
      recheck: recheckResult,
      wording,
      textReview: plan ? plan.textReview : null,
      alertText: plan ? plan.alertText : [],
      plan,
      receipts: gate.receipts(),
    };
  }

  /** The hub's actions, by name. Effects must match ACTION_EFFECTS (effects.js). */
  const actions = {
    /** read: the exact sentence for each desk, and what the gate has seen so far. */
    get_disclosure_view: () => ({
      ...prepareRequests(),
      sent: rows.map((r) => ({ desk: r.desk, decision: r.decision, sentence: r.sentence, fields: r.fields })),
    }),
    /**
     * write: makes the plan. With slyFacts (the model-driven flow), it uses the facts the
     * runtime passed up from the desks. Without them, it calls the desks directly (coordinator).
     */
    compose_plan: (/** @type {{situation: string, modelText?: string, slyFacts?: Record<string, unknown>}} */ args) =>
      args.slyFacts !== undefined
        ? composeFromFacts({ situation: args.situation, modelText: args.modelText, slyFacts: args.slyFacts })
        : firstPlan(args.situation, { modelText: args.modelText }),
    /** write: keeps the current plan in this browser. */
    save_plan: () => (plan ? { ok: true, planCreatedAt: plan.createdAt } : { ok: false, reason: "Make a plan first." }),
    /** write: receipts are recorded by the gate itself, never by a model's call. */
    record_consent_receipt: () => ({ ok: true, receipts: gate.receipts().length }),
    /** irreversible: household details leave the device as a file. */
    export_plan_pack: async () => {
      if (!plan) return { ok: false, reason: "Make a plan first." };
      const approved = await confirm({ action: "export_plan_pack", summary: "Save a plan file. It includes your household details and the contacts you chose for check-in. It leaves this browser only when you save it." });
      if (approved !== true) return { ok: false, reason: "Not confirmed. Nothing was written." };
      const files = planPackFiles({ plan, household: vault.householdForExport() });
      return { ok: true, json: files.json, html: files.html };
    },
    /** irreversible: a check-in message the visitor sends from their own phone or email. */
    prepare_checkin_dispatch: async (/** @type {{status: string, etaMinutes?: number}} */ args) => {
      if (!plan) return { ok: false, reason: "Make a plan first." };
      const approved = await confirm({ action: "prepare_checkin_dispatch", summary: "Prepare a check-in message for your contacts. You send it yourself, from your own phone or email." });
      if (approved !== true) return { ok: false, reason: "Not confirmed. Nothing was prepared." };
      return prepareCheckin({ household: vault.householdForExport(), plan, status: args.status, etaMinutes: args.etaMinutes, now: now() });
    },
  };

  return { ok: true, mode, vault, gate, beginTurn, firstPlan, recheck, prepareRequests, composeFromFacts, modelContext, snapshot, actions };
}
