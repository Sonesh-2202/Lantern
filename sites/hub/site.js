// The hub page. It does four things:
//   1. reads the demo model's state flag (api/llm/status) and shows it;
//   2. boots the browser runtime, and points engine.onConsent at the consent gate in core;
//   3. builds the household's plan in one of two ways, through the same gate:
//        - with the model: the runtime's front agent asks the desks, one card per call;
//        - without it (deterministic): the page calls each desk's public read directly;
//   4. starts a drill on request: index.html?drill=flood&start=1 runs the drill once loaded.

import { createSession, describeMode, drillSituation, DRILL_SCENARIOS } from "./lib/index.js";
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
  const shown = currentMode();
  const next = createSession({
    household: state.household,
    desks: state.config.desks,
    transport: directTransport,
    ask: (view) => askVisitor(view),
    confirm: (ask) => approvals.runtime === true || window.confirm(ask.summary),
    requestedMode: shown.mode === "byok" || shown.mode === "demo_proxy" ? shown.mode : "deterministic",
    hasKey: shown.mode === "byok",
    proxyLive: shown.mode === "demo_proxy",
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

/**
 * The mode the page shows, read from the real state: the visitor's key and the runtime's router
 * (from the running engine), and the demo proxy's state (from the last status read). Every label
 * about the model on this page comes from this one function, and core's describeMode does the rest.
 * A test harness that uses a scripted router sets window.LANTERN_ROUTER_SCRIPTED before the page loads.
 * @returns {ReturnType<typeof describeMode>}
 */
function currentMode() {
  const engine = state.engine;
  const key = engine ? String(engine.byokKey || "") : "";
  return describeMode({
    hasKey: key !== "" && key !== "demo",
    proxyState: state.llm ? state.llm.state : null,
    proxyReason: state.llm ? state.llm.reason : null,
    scripted: (!!engine && engine.mockLLM === true) || window.LANTERN_ROUTER_SCRIPTED === true,
  });
}

/** Show the mode the visitor is in. */
function renderStatus() {
  const el = $("#hub-status");
  if (!el || !state.llm) return;
  const shown = currentMode();
  el.textContent = `Model mode: ${shown.label}`;
  el.dataset.state = state.llm.state;
  el.dataset.mode = shown.mode;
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
    // Each press of "Make the plan" is one visitor message, with its own budget.
    session().beginTurn();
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
 * Start a new budget for each visitor message the runtime runs. The runtime gives each message its
 * own limits (90 s, 24 agent calls, one call per partner), so the hub's counts start again too.
 * @param {any} engine
 */
function wrapRuntimeTurns(engine) {
  const runTurn = engine.runTurn.bind(engine);
  engine.runTurn = (/** @type {string} */ text, /** @type {any} */ options) => {
    session().beginTurn();
    renderStatus(); // a key the visitor set since the last message changes the label now
    return runTurn(text, options);
  };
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
    wrapRuntimeTurns(state.engine);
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
  /** The label the page shows, and the state it was derived from. */
  label: () => currentMode(),
  /** @param {any} household */
  setHousehold: (household) => { state.household = household; makeSession(); },
  /** Deterministic mode: the page builds the plan itself, one consent card per desk call. */
  plan: (/** @type {string} */ situation) => planDeterministic(situation),
};

start();
