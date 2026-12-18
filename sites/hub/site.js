// The hub page. It does four things:
//   1. reads the demo model's state flag (api/llm/status) and shows it;
//   2. boots the browser runtime, and points engine.onConsent at the consent gate in core;
//   3. builds the household's plan in one of two ways, through the same gate:
//        - with the model: the runtime's front agent asks the desks, one card per call;
//        - without it (deterministic): the page calls each desk's public read directly;
//   4. starts a drill on request: index.html?drill=flood&start=1 runs the drill once loaded.

import { createSession, drillSituation, DRILL_SCENARIOS } from "./lib/index.js";
import { approvals, session, setSession } from "./hub-session.js";
import { askVisitor } from "./hub-card.js";

const base = new URL("./", import.meta.url).href;
const $ = (/** @type {string} */ selector) => document.querySelector(selector);

/** @type {{config: any, llm: any, engine: any, household: any, drill: string | null}} */
const state = { config: null, llm: null, engine: null, household: null, drill: null };

/**
 * Read the demo model's state flag from the proxy.
 * @param {any} config
 * @returns {Promise<{state: string, mode: string, reason: string}>}
 */
async function readLlmState(config) {
  try {
    const response = await fetch(new URL(config.statusPath, base), { cache: "no-store" });
    const body = await response.json();
    return { state: String(body.state), mode: String(body.mode), reason: String(body.reason || "") };
  } catch {
    return { state: "unreachable", mode: "deterministic", reason: "The demo model's status could not be read." };
  }
}

/**
 * The page's public desk read, for deterministic mode. The consent gate has already allowed
 * the exact sentence for this call before this runs.
 * @param {{desk: {type: string, origin: string}, request: Record<string, any>}} call
 * @returns {Promise<{ok: boolean, body: unknown, agentCalls: number}>}
 */
async function directTransport({ desk, request }) {
  const params = new URLSearchParams();
  let path;
  if (desk.type === "hazard") {
    path = "api/alerts";
    params.set("cell", request.cell);
    if (request.drill) { params.set("drill", "1"); params.set("scenario", request.drill); }
  } else if (desk.type === "shelter") {
    path = "api/shelters";
    params.set("op", "find");
    params.set("cell", request.cell);
    params.set("partySize", String(request.partySize));
    for (const flag of ["wheelchair", "stepFree", "medicalPower", "refrigeration"]) if (request[flag]) params.set(flag, "1");
    if (request.pets) params.set("pets", String(request.pets));
  } else {
    path = "api/care";
    params.set("op", "find");
    params.set("cell", request.cell);
    params.set("kinds", request.kinds.join(","));
    if (request.medicalPower) params.set("medicalPower", "1");
  }
  const response = await fetch(`${desk.origin}/${path}?${params}`, { headers: { accept: "application/json" }, credentials: "omit", cache: "no-store" });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, body, agentCalls: 0 };
}

/**
 * Create the hub session for the current household, mode and drill, and wire the runtime to it.
 */
function makeSession() {
  const engineKey = state.engine ? state.engine.byokKey : "";
  const hasKey = !!engineKey && engineKey !== "demo";
  const live = state.llm.state === "live";
  const next = createSession({
    household: state.household,
    desks: state.config.desks,
    transport: directTransport,
    ask: (view) => askVisitor(view),
    confirm: (ask) => approvals.runtime === true || window.confirm(ask.summary),
    requestedMode: hasKey ? "byok" : live ? "demo_proxy" : "deterministic",
    hasKey,
    proxyLive: live,
    region: state.config.region,
    drill: state.drill,
  });
  if (!next.ok) throw new Error(`The household profile is not valid: ${next.errors[0].path} ${next.errors[0].message}`);
  setSession(next);
  // The runtime asks through engine.onConsent before any partner call. The gate decides.
  if (state.engine) state.engine.onConsent = (/** @type {any} */ info) => next.gate.onConsent(info);
  renderStatus();
  return next;
}

/** Show the state flag the front end must show. */
function renderStatus() {
  const el = $("#hub-status");
  if (!el || !state.llm) return;
  const live = state.llm.state === "live";
  el.textContent = live
    ? "Mode: demo model (Otari, through the Lantern proxy)."
    : `Mode: deterministic. ${state.llm.reason} The plan is built by rules, with no model call.`;
  el.dataset.state = state.llm.state;
  el.dataset.mode = live ? "demo_proxy" : "deterministic";
}

/** @param {string} text */
function renderPlan(text) {
  const el = $("#plan");
  if (el) el.textContent = text;
}

/** @param {string} text */
function renderError(text) {
  const el = $("#plan-error");
  if (el) el.textContent = text;
}

/**
 * Build the plan without the model: the page calls each desk through the consent gate.
 * @param {string} situation
 */
async function planDeterministic(situation) {
  renderError("");
  try {
    const out = await session().firstPlan(situation);
    renderPlan(out.text);
  } catch (error) {
    renderError(/** @type {Error} */ (error).message);
  }
}

/**
 * Read the drill scenario from the page address, if one is named.
 * @returns {{scenario: string | null, start: boolean}}
 */
function drillFromUrl() {
  const params = new URLSearchParams(location.search);
  const scenario = params.get("drill");
  return {
    scenario: scenario && DRILL_SCENARIOS.includes(scenario) ? scenario : null,
    start: params.get("start") === "1",
  };
}

/** Refresh the state flag from the proxy. */
async function refreshStatus() {
  state.llm = await readLlmState(state.config);
  renderStatus();
}

/**
 * Boot the runtime, read the state, and make the first session.
 */
async function start() {
  state.config = await (await fetch(new URL("hub-config.json", base), { cache: "no-store" })).json();
  state.household = state.config.sampleHousehold;
  state.llm = await readLlmState(state.config);
  renderStatus();
  const url = drillFromUrl();
  state.drill = url.scenario;
  if ($("#drill")) $("#drill").value = url.scenario || "";
  try {
    const { boot } = await import("./runtime/index.js");
    const booted = await boot("#agent-app", {
      originUrl: base.replace(/\/$/, ""),
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href,
    });
    state.engine = booted.engine;
  } catch (error) {
    // The page keeps working without the runtime, in deterministic mode.
    console.error("The assistant could not start", error);
  }
  makeSession();
  if (url.scenario && url.start) await runDrill(url.scenario);
  setInterval(refreshStatus, state.config.statusRefreshMs);
}

/**
 * Run a drill: a new session with the drill marker, then the first plan on the drill situation.
 * @param {string} scenario
 */
async function runDrill(scenario) {
  state.drill = scenario;
  makeSession();
  await planDeterministic(drillSituation(scenario));
}

/**
 * Download a text file the visitor chose to save.
 * @param {string} name
 * @param {string} type
 * @param {string} text
 */
function download(name, type, text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$("#make-plan")?.addEventListener("click", () => planDeterministic(String($("#situation").value || "")));
$("#run-drill")?.addEventListener("click", () => {
  const scenario = String($("#drill").value || "");
  if (DRILL_SCENARIOS.includes(scenario)) runDrill(scenario);
});
$("#save-pack")?.addEventListener("click", async () => {
  const out = await session().actions.export_plan_pack();
  if (out.ok) {
    download("lantern-plan.json", "application/json", out.json);
    download("lantern-plan.html", "text/html", out.html);
  } else renderError(out.reason);
});

/**
 * A small surface for the leak test and for debugging. Reads and the household setter only;
 * nothing here sends anything.
 */
window.lanternHub = {
  ready: () => state.llm !== null,
  session: () => session(),
  snapshot: () => session().snapshot(),
  receipts: () => session().gate.receipts(),
  modelContext: () => session().modelContext(),
  status: () => state.llm,
  mode: () => session().mode,
  /** @param {any} household */
  setHousehold: (household) => { state.household = household; makeSession(); },
  /** Deterministic mode: the page builds the plan itself, one consent card per desk call. */
  plan: (/** @type {string} */ situation) => planDeterministic(situation),
};

start();
