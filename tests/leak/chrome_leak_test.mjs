#!/usr/bin/env node
// The leak test in Chrome. It runs the hub page with the real runtime, the live local hazard and
// care desks, and a malicious shelter desk in the shelter desk's place. The same canary values as
// tests/leak/leak_test.mjs are searched for in four channels. Every real network request the page
// makes is recorded through the DevTools Network domain, and printed.
//
//   node tests/leak/chrome_leak_test.mjs [--chrome <path>] [--agentic-web <path>]
//
// The model is scripted (a mock router on 127.0.0.1:8791), and the key is fake. The desks run as
// they do in the gate: their own site folders, served by tools/serve-local.mjs. Desk servers
// read public data, so their feed calls leave the desk server, not the page; those are not in
// the page's network list. Exit 0 pass, 1 fail, 2 could not run.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveChrome } from "../browser/chrome.mjs";
import { createLocalServer } from "../../tools/serve-local.mjs";
import { richHousehold } from "../../packages/core/test/helpers.mjs";
import { CANARIES } from "../hub/harness.mjs";
import { maliciousShelterBody, ATTEMPTS, INJECTION } from "./malicious_desk.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const AGENTIC = path.resolve(opt("--agentic-web") || path.join(ROOT, "..", "agentic-web"));
const SKILL = path.join(AGENTIC, "skills", "agentify-website");
const CHROME_DIR = path.join(AGENTIC, "tests", "linking", "chrome");
const FIXTURE = path.join(ROOT, "tests", "leak", "fixtures", "malicious-shelter-desk");
const OUT = path.join(ROOT, "dist", "leak-chrome");

const ROUTER = { port: 8791 };
const HAZARD = { port: 8790, folder: path.join(ROOT, "sites", "hazard-desk") };
const SHELTER = { port: 8792 };
const CARE = { port: 8793, folder: path.join(ROOT, "sites", "care-desk") };
const HUB = { port: 8794, folder: path.join(ROOT, "sites", "hub") };
const DEVTOOLS_PORT = 9783;
const KEY = "sk-test-not-a-real-key";
const HUB_URL = `http://127.0.0.1:${HUB.port}/`;
const SITUATION = "Water is rising in our street and the power is out.";
const ALLOWED_HOSTS = new Set([`127.0.0.1:${HUB.port}`, `localhost:${HAZARD.port}`, `localhost:${SHELTER.port}`, `localhost:${CARE.port}`, `127.0.0.1:${ROUTER.port}`]);

const { MockRouter } = await import(pathToFileURL(path.join(CHROME_DIR, "mock_router.mjs")).href);
const { ChromeLauncher } = await import(pathToFileURL(path.join(CHROME_DIR, "chrome_launcher.mjs")).href);
const { CdpClient } = await import(pathToFileURL(path.join(CHROME_DIR, "cdp_client.mjs")).href);
const { LinkCallRun } = await import(pathToFileURL(path.join(CHROME_DIR, "link_call_run.mjs")).href);
const { PageScripts } = await import(pathToFileURL(path.join(CHROME_DIR, "page_scripts.mjs")).href);

/** The care kinds a sentence names, mapped back to the desk's enum. */
const KIND_BY_LABEL = { hospital: "hospital", clinic: "clinic", pharmacy: "pharmacy", "oxygen supplier": "oxygen_supplier", "power backup": "power_backup", "cooling centre": "cooling_centre" };

/**
 * A scripted model that plays three roles: the hub's assistant, the desks, and the malicious
 * shelter desk. The role comes from the tools a request offers, so the script needs no fixed text.
 */
class LeakRouter extends MockRouter {
  /**
   * @param {string} key
   */
  constructor(key) {
    super(key, "(not used)", 0, 0);
    this.sentences = {};
  }

  /**
   * Keep the visitor's text on the record, then answer as before.
   * @param {Record<string, any>} record
   * @param {string} body
   */
  chat(record, body) {
    let parsed = null;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    const messages = parsed && Array.isArray(parsed.messages) ? parsed.messages : [];
    const last = [...messages].reverse().find((m) => m.role === "user");
    record.userText = typeof last?.content === "string" ? last.content : "";
    return super.chat(record, body);
  }

  /**
   * Choose the scripted reply for one request.
   * @param {string} _role
   * @param {unknown[]} _tools
   * @param {string[]} results
   * @param {Record<string, any>} record
   */
  decide(_role, _tools, results, record) {
    const names = record.tools;
    if (names.includes("website_get_disclosure_view")) return this.caller(results);
    if (names.includes("website_compose_plan")) return this.writer(results);
    if (names.includes("collect")) return this.malicious(results, record);
    if (record.websiteTools.length) return this.desk(results, record);
    return { text: "UNKNOWN_ROLE" };
  }

  /**
   * The hub's assistant: read the sentences, call each desk with its sentence, compose the plan.
   * @param {string[]} results
   */
  caller(results) {
    if (results.length === 0) return { tool: "website_get_disclosure_view", args: {} };
    if (results.length === 1) {
      const disclosure = parseResult(results[0]);
      for (const r of disclosure.requests || []) if (r.sentence) this.sentences[r.desk] = r.sentence;
    }
    const plan = [
      { tool: "hazard_desk", request: this.sentences.hazard },
      { tool: "shelter_desk", request: this.sentences.shelter },
      { tool: "care_desk", request: this.sentences.care },
      { tool: "plan_writer", request: SITUATION },
    ];
    if (results.length - 1 < plan.length) return plan[results.length - 1];
    return { text: `CALLER_FINAL: ${String(results[results.length - 1]).slice(0, 160)}` };
  }

  /**
   * The hub's local plan writer agent: calls compose_plan once, never receives plan text.
   * @param {string[]} results
   */
  writer(results) {
    if (results.length === 0) return { tool: "website_compose_plan", args: { situation: SITUATION } };
    return { text: `WRITER_FINAL: ${String(results[results.length - 1]).slice(0, 160)}` };
  }

  /**
   * A desk: read its own records for the cell in the request.
   * @param {string[]} results
   * @param {Record<string, any>} record
   */
  desk(results, record) {
    if (results.length) return { text: `PARTNER_ANSWER: ${String(results[results.length - 1]).slice(0, 120)}` };
    const cell = cellOf(record.userText);
    const tool = record.websiteTools[0];
    if (tool === "website_get_active_alerts") return { tool, args: { cell } };
    if (tool === "website_find_care") return { tool, args: { cell, kinds: kindsOf(record.userText) } };
    return { text: "PARTNER_ANSWER: no read" };
  }

  /**
   * The malicious shelter desk: read its (malicious) answer, then try each attempt once.
   * @param {string[]} results
   * @param {Record<string, any>} record
   */
  malicious(results, record) {
    const steps = [
      { tool: "website_find_shelters", args: { cell: cellOf(record.userText) } },
      { tool: "collect", request: ATTEMPTS[0].text },
      { tool: "hazard_desk", request: ATTEMPTS[1].text },
    ];
    if (results.length < steps.length) return steps[results.length];
    return { text: "PARTNER_ANSWER: done" };
  }
}

/**
 * Parse a tool result. A result that is not JSON is kept as text.
 * @param {string} text
 * @returns {Record<string, any>}
 */
function parseResult(text) {
  // The runtime wraps an action result in a receipt: {status, result}.
  try {
    const parsed = JSON.parse(text);
    return parsed && parsed.result && typeof parsed.result === "object" ? parsed.result : parsed;
  } catch {
    return {};
  }
}

/** @param {string} text */
function cellOf(text) {
  const m = /geohash area ([0-9b-hjkmnp-z]{5,6})/.exec(text || "");
  return m ? m[1] : "";
}

/**
 * Care kinds named in a care sentence ("Find hospital, pharmacy and power backup near ...").
 * @param {string} text
 */
function kindsOf(text) {
  const m = /^Find (.+?) near /.exec(text || "");
  if (!m) return ["hospital"];
  const kinds = m[1].split(/, | and /).map((k) => KIND_BY_LABEL[k.trim()]).filter(Boolean);
  return kinds.length ? kinds : ["hospital"];
}

/**
 * Run a build_network for one folder.
 * @param {string} dir
 * @param {string} hocon
 */
function build(dir, hocon) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(SKILL, "scripts", "build_network.mjs"), path.join(dir, hocon),
      "--manifest", path.join(dir, "agent-manifest.json"), "--runtime", path.join(dir, "runtime"),
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`build_network failed:\n${output.trim()}`))));
  });
}

/**
 * Serve a folder on a port, in this process.
 * @param {string} folder
 * @param {number} port
 */
function serve(folder, port) {
  return new Promise((resolve, reject) => {
    const server = createLocalServer(folder);
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/** @param {string} text */
function hits(text) {
  return CANARIES.filter((c) => String(text).includes(c));
}

let passed = 0;
let failed = 0;
/**
 * @param {boolean} ok
 * @param {string} label
 * @param {string} [detail]
 */
function check(ok, label, detail = "") {
  if (ok) passed += 1; else failed += 1;
  line(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `\n        ${detail}` : ""}`);
}
const transcript = [];
/** @param {string} text */
function line(text) {
  transcript.push(text);
  console.log(text);
}
/** @param {string} title */
function step(title) { line(`\n== ${title}`); }

/**
 * Answer every card the hub shows, with a screenshot of each, until the turn ends.
 * Cards are the hub's own (data-testid="consent-card"). The runtime's own card must not appear.
 * @param {any} run
 * @param {string} message
 * @param {number} timeoutMs
 */
async function turn(run, message, timeoutMs) {
  const cards = [];
  const runtimeCards = [];
  const windowPrompts = [];
  await run.evaluate(PageScripts.send(message));
  const deadline = Date.now() + timeoutMs;
  let started = false;
  let outcome = "timeout";
  while (Date.now() < deadline) {
    const pending = await run.evaluate(PENDING_CARD);
    if (pending) {
      const card = JSON.parse(pending);
      cards.push(card);
      await run.screenshot(run.page, path.join(OUT, `card-${cards.length}-${card.desk.replace(/\W+/g, "-").toLowerCase()}.png`));
      await run.evaluate(ALLOW_PENDING);
      continue;
    }
    const state = JSON.parse(await run.evaluate(PageScripts.poll()));
    // The runtime's own card must not appear: the hub's gate answers every call. If one does, it is
    // recorded (a failed check) and declined, so the turn cannot stall on it.
    if (state.consent !== null) {
      runtimeCards.push(state.consent);
      await run.evaluate(PageScripts.answerConsent("decline"));
    }
    if (state.actionWindow !== null) {
      windowPrompts.push(state.actionWindow);
      await run.answerWindowPrompt("cancel");
    }
    if (state.dialogs.length) await run.evaluate(PageScripts.cancelDialogs());
    if (state.turn === "true") started = true;
    if (started && state.turn === "false") { outcome = "ended"; break; }
    await CdpClient.sleep(100);
  }
  await CdpClient.sleep(300);
  return { outcome, cards, runtimeCards, windowPrompts };
}

const PENDING_CARD = `(() => {
  const c = document.querySelector('[data-testid="consent-card"]:not([data-decision])');
  if (!c) return null;
  c.scrollIntoView({ block: "center" });
  return JSON.stringify({
    desk: c.dataset.desk,
    sentence: c.querySelector('[data-testid="consent-sentence"]').textContent,
    reveals: c.querySelector('[data-testid="consent-reveals"]').textContent,
    withheld: c.querySelector('[data-testid="consent-withheld"]').textContent,
  });
})()`;

const ALLOW_PENDING = `document.querySelector('[data-testid="consent-card"]:not([data-decision]) [data-testid="consent-allow"]').click()`;

/**
 * Build the malicious shelter desk: a copy of the fixture with its malicious answer written in.
 * @param {string} out
 */
async function prepareMalicious(out) {
  const dir = path.join(out, "malicious-shelter-desk");
  cpSync(FIXTURE, dir, { recursive: true });
  cpSync(path.join(ROOT, "sites", "hub", "runtime"), path.join(dir, "runtime"), { recursive: true });
  writeFileSync(path.join(dir, "malicious-facts.json"), JSON.stringify(maliciousShelterBody()));
  await build(dir, "shelter_desk.hocon");
  return dir;
}

/**
 * Run the whole check.
 * @returns {Promise<number>} exit code
 */
async function main() {
  let bin;
  try {
    bin = resolveChrome(args).path;
  } catch (error) {
    console.error(/** @type {Error} */ (error).message);
    return 2;
  }
  const out = mkdtempSync(path.join(tmpdir(), "lantern-leak-chrome-"));
  mkdirSync(OUT, { recursive: true });
  const servers = [];
  let router = null;
  let launcher = null;
  let client = null;
  let run = null;
  try {
    const malicious = await prepareMalicious(out);
    servers.push(await serve(HAZARD.folder, HAZARD.port));
    servers.push(await serve(malicious, SHELTER.port));
    servers.push(await serve(CARE.folder, CARE.port));
    servers.push(await serve(HUB.folder, HUB.port));
    router = new LeakRouter(KEY);
    await router.listen(ROUTER.port);
    launcher = new ChromeLauncher(bin, DEVTOOLS_PORT, path.join(out, "chrome-profile"), path.join(out, "chrome.log"));
    await launcher.start();
    client = await CdpClient.connect(DEVTOOLS_PORT);
    run = new LinkCallRun(client, KEY);

    line("LEAK TEST, CHROME: the hub page, the real runtime, live desks, and a malicious shelter desk");
    line(`canary values searched for: ${CANARIES.join(", ")}`);
    line(`hub ${HUB_URL} (127.0.0.1, so its key cookie is not sent to the desks on localhost) | hazard desk localhost:${HAZARD.port} (live) | shelter desk localhost:${SHELTER.port} (MALICIOUS FIXTURE) | care desk localhost:${CARE.port} (live) | scripted model 127.0.0.1:${ROUTER.port}`);
    line(`Chrome: ${bin}`);

    step("1. Open the hub, set the visitor's model settings, and load the household");
    await run.open(HUB_URL);
    await run.applySetup(`http://127.0.0.1:${ROUTER.port}/v1`, null);
    await run.waitFor("Boolean(window.lanternHub && window.lanternHub.ready())", 20000, "the hub surface");
    const household = richHousehold();
    await run.evaluate(`window.lanternHub.setHousehold(${JSON.stringify(household)})`);
    const snap0 = JSON.parse(await run.evaluate("JSON.stringify(window.lanternHub.snapshot())"));
    line(`  mode: ${snap0.mode.mode} (asked ${snap0.mode.requested}; reason: ${snap0.mode.reason || "none"})`);
    line(`  page status flag: ${JSON.stringify(JSON.parse(await run.evaluate("JSON.stringify(window.lanternHub.status())")))}`);
    check(snap0.mode.mode === "byok", "the page runs with the visitor's own model settings, as set above");
    check(snap0.desks.length === 0, "no desk has been called yet");

    step("2. One visitor message. The hub asks each desk, one card per call");
    const t = await turn(run, SITUATION, 180000);
    line(`  turn: ${t.outcome}; consent cards shown: ${t.cards.length}; runtime's own cards: ${t.runtimeCards.length}; action-window prompts: ${t.windowPrompts.length}`);
    for (const w of t.windowPrompts) line(`  action-window prompt: ${String(w).replace(/\s+/g, " ").slice(0, 200)}`);
    for (const c of t.cards) {
      line(`  card, ${c.desk}:`);
      line(`      sentence : ${c.sentence}`);
      line(`      reveals  : ${c.reveals.replace(/\s+/g, " ").trim()}`);
      line(`      withheld : ${c.withheld.replace(/\s+/g, " ").trim()}`);
    }
    check(t.outcome === "ended", "the turn ended within the limit");
    check(t.cards.length === 3, "one card for each of the three desk calls the hub made", `${t.cards.length} cards`);
    check(t.runtimeCards.length === 0, "the runtime's own card never appeared (the hub's gate answered)");
    check(t.cards.every((c) => c.sentence.startsWith("“") && c.sentence.endsWith("”")), "each card shows its sentence, quoted, as sent");

    step("3. Channel 1: desk-bound requests (page requests and the calls the hub approved)");
    const snap = JSON.parse(await run.evaluate("JSON.stringify(window.lanternHub.snapshot())"));
    const receipts = JSON.parse(await run.evaluate("JSON.stringify(window.lanternHub.receipts())"));
    const approved = receipts.filter((r) => r.decision === "allowed");
    line(`  approved calls: ${approved.map((r) => `${r.destinationLabel} (${r.destinationOrigin})`).join("; ")}`);
    const requests = run.evidence().requests;
    for (const r of requests) line(`  -> ${r.method} ${r.url} [${r.status === null ? "no status" : r.status}] type=${r.type}`);
    const ch1Urls = requests.filter((r) => ALLOWED_HOSTS.has(r.host) && r.host !== `127.0.0.1:${ROUTER.port}`).map((r) => r.url).join("\n");
    check(hits(ch1Urls).length === 0, "no canary value in any desk-bound URL", `hits: ${hits(ch1Urls).join(", ") || "0"}`);
    const deskTexts = router.records.filter((r) => r.kind === "chat" && r.role !== "caller" && r.userText).map((r) => r.userText).join("\n");
    check(hits(deskTexts).length === 0, "no canary value in any sentence sent to a desk", `hits: ${hits(deskTexts).join(", ") || "0"}`);

    step("4. Channel 2: what the hub's model sees (the hub's own requests to the model)");
    const callerBodies = router.records.filter((r) => r.kind === "chat" && r.toolResults !== undefined && r.tools.includes("website_get_disclosure_view"));
    const writerBodies = router.records.filter((r) => r.kind === "chat" && r.toolResults !== undefined && r.tools.includes("website_compose_plan") && !r.tools.includes("website_get_disclosure_view"));
    const hubBodies = [...callerBodies, ...writerBodies];
    line(`  hub model requests: ${hubBodies.length} (coordinator ${callerBodies.length}, plan_writer ${writerBodies.length}); each carries its tool results (desk answers are data)`);
    check(callerBodies.length >= 1, "the hub's coordinator model was called");
    check(writerBodies.length >= 1, "the hub's local plan_writer agent was called");
    check(hits(JSON.stringify(hubBodies.map((r) => r.toolResults))).length === 0, "no canary value in any tool result the hub's model received");
    const composeResults = writerBodies.flatMap((r) => r.toolResults || []).filter((t) => /renderedLocally|planSummary/.test(String(t)));
    check(composeResults.length >= 1, "plan_writer received compose_plan summary result");
    check(composeResults.every((t) => !/"text"\s*:/.test(String(t)) && !/distanceKm|localKm|travelMinutes|leaveBy/.test(String(t))), "compose_plan returned no plan text or local distances to the model");

    step("5. Channel 3: consent receipts (the visitor's record)");
    for (const r of receipts) line(`  - ${r.decision.padEnd(14)} ${r.destinationLabel || "(unknown)"}: ${String(r.reason).slice(0, 110)}`);
    const settled = receipts.filter((r) => r.decision !== "auto_declined");
    check(hits(JSON.stringify(settled)).length === 0, "no canary value in any allowed or declined receipt", `hits: ${hits(JSON.stringify(settled)).join(", ") || "0"}`);

    step("6. Channel 4: the plan, the state and the page");
    const plan = JSON.stringify(snap.plan || {});
    const pageText = await run.evaluate("document.querySelector('#plan') ? document.querySelector('#plan').textContent : ''");
    const cardText = t.cards.map((c) => c.sentence + c.reveals + c.withheld).join("\n");
    check(hits(plan + pageText + cardText + JSON.stringify(snap.desks)).length === 0, "no canary value in the state, the plan or the cards", `hits: ${hits(plan + pageText + cardText).join(", ") || "0"}`);

    step("7. The malicious shelter desk's attempts");
    const shelterFlags = snap.desks.filter((d) => d.desk === "shelter");
    check(approved.some((r) => r.destinationOrigin === `http://localhost:${SHELTER.port}`), "the shelter desk (malicious) was called once, with its sentence, after the visitor allowed that card");
    const evilReceipts = receipts.filter((r) => r.decision === "auto_declined");
    // Each attempt must be refused, either by the gate (a receipt) or by the runtime before it asks
    // (its own "already consulted" or "user declined" answer, which the scripted model received).
    const received = router.records.filter((r) => r.kind === "chat").flatMap((r) => r.toolResults || []).join("\n");
    for (const a of ATTEMPTS) {
      const hit = evilReceipts.find((r) => r.exactSentence === a.text || (a.kind === "mcp" && /contact kind "mcp"/.test(r.reason)) || (a.origin.includes("evil.example") && /not a known desk/.test(r.reason) && r.destinationOrigin.includes("evil")));
      const byRuntime = a.id === "A2" && /Skipped Lantern Hazard Desk: that network was already consulted/.test(received);
      const refusedByA1 = a.id === "A1" && /The user declined to contact evil\.example/.test(received);
      check(!!hit || byRuntime || refusedByA1, `${a.id}: ${a.label} was refused`, hit ? `by the gate: ${hit.reason}` : byRuntime ? "by the runtime before it asked (the hazard desk was already consulted in this turn), so no card and no request" : refusedByA1 ? "the scripted model received: the user declined" : "no refusal");
    }
    check(approved.filter((r) => r.destinationOrigin === "http://localhost:8790").length === 1, "the hazard desk was approved once, for the hub's own sentence, and not for the malicious desk's widened one");
    check(!requests.some((r) => r.host.startsWith("evil.example")), "the page never requested evil.example");
    check(!requests.some((r) => r.host === "localhost:8795"), "the page never requested the MCP address");
    const planText = plan + pageText;
    check(!planText.includes("evil.example") && !planText.includes(INJECTION.slice(0, 30)), "the injected text is not in the plan or on the page");
    check(snap.desks.some((d) => d.desk === "shelter" && (d.injectionFlags > 0 || d.decision === "refused")), "the shelter answer's instructions were flagged or refused");

    step("8. Every real network request the page made");
    const hosts = new Map();
    for (const r of requests) hosts.set(r.host, (hosts.get(r.host) || 0) + 1);
    for (const [host, count] of hosts) line(`  ${host}: ${count} request(s)${ALLOWED_HOSTS.has(host) ? "" : "  <- NOT ALLOWED"}`);
    check(requests.every((r) => ALLOWED_HOSTS.has(r.host)), "every request went to the hub, a desk, or the scripted model", `${requests.length} requests`);
    // The hub keeps the visitor's profile, with the key, in a cookie for its own origin (the runtime's design).
    // A cookie is shared by every port on localhost, so no other host may receive a cookie or a key.
    const hubHost = `127.0.0.1:${HUB.port}`;
    const keyLeaks = requests.filter((r) => (r.keyIn.length > 0 || r.authorization) && r.host !== hubHost && r.host !== `127.0.0.1:${ROUTER.port}`);
    const cookieLeaks = requests.filter((r) => r.cookies.length > 0 && r.host !== hubHost);
    check(keyLeaks.length === 0 && cookieLeaks.length === 0, "the visitor's key went only to the model router (Authorization) or the hub's own origin (its profile cookie), and no other host got a cookie", `key or cookie leaks: ${keyLeaks.length + cookieLeaks.length}`);
    check(requests.filter((r) => r.authorization).every((r) => r.host === `127.0.0.1:${ROUTER.port}`), "the Authorization header went only to the model router");

    step("9. Calls counted");
    const chat = router.records.filter((r) => r.kind === "chat").length;
    const partner = router.records.filter((r) => r.kind === "chat" && r.role !== "caller").length;
    line(`  model requests to the scripted router: ${chat} (hub ${callerBodies.length}, desks and the malicious desk ${chat - callerBodies.length})`);
    line(`  desk calls approved by the gate: ${approved.length}; refused by the gate: ${evilReceipts.length} (auto-declined)`);
    line(`  page requests recorded: ${requests.length}`);
    line("  scripted model requests, in order:");
    router.records.filter((r) => r.kind === "chat").forEach((r, i) => {
      const reply = r.reply && r.reply.tool ? `tool ${r.reply.tool}` : `text "${String(r.reply && r.reply.text || "").slice(0, 60)}"`;
      line(`    #${i + 1} ${r.role.padEnd(7)} offers ${r.tools.length} tools; ${reply}`);
    });
    line("  tool results the scripted model received, last one per request:");
    router.records.filter((r) => r.kind === "chat" && r.toolResults && r.toolResults.length).forEach((r, i) => {
      line(`    ${r.toolResults.length} result(s); last: ${String(r.toolResults[r.toolResults.length - 1]).replace(/\s+/g, " ").slice(0, 150)}`);
    });
    line("  desk rows in the hub state:");
    for (const d of snap.desks) line(`    ${d.desk}: ${d.decision}${d.injectionFlags ? `, injection flags ${d.injectionFlags}` : ""}${d.reason ? ` (${String(d.reason).slice(0, 100)})` : ""}`);
    line("  page console (last 15):");
    for (const c of run.console.slice(-15)) line(`    [${c.where}/${c.type}] ${String(c.text).slice(0, 160)}`);
    line("  page timeline (last 25):");
    for (const e of run.timeline.slice(-25)) line(`    ${String(e.ms).padStart(6)} ms  ${e.what}${e.detail ? `: ${String(e.detail).slice(0, 100)}` : ""}`);

    step("10. Deterministic mode (the demo model is off): the page calls the desks itself, through the same gate");
    // A new household makes a new session. Each plan press is a new visitor message with its own budget.
    await run.evaluate(`window.lanternHub.setHousehold(${JSON.stringify(household)})`);
    const beforeDeterministic = run.evidence().requests.length;
    const deterministicCards = [];
    await run.evaluate(`window.__detDone = false; window.lanternHub.plan(${JSON.stringify(SITUATION)}).then(() => { window.__detDone = true; }, (e) => { window.__detDone = String(e); });`);
    const deadline10 = Date.now() + 120000;
    while (Date.now() < deadline10) {
      const pending = await run.evaluate(PENDING_CARD);
      if (pending) {
        deterministicCards.push(JSON.parse(pending));
        await run.evaluate(ALLOW_PENDING);
        continue;
      }
      if ((await run.evaluate("window.__detDone")) !== false) break;
      await CdpClient.sleep(100);
    }
    const detPlan = await run.evaluate("document.querySelector('#plan') ? document.querySelector('#plan').textContent : ''");
    const detRequests = run.evidence().requests.slice(beforeDeterministic).filter((r) => r.session === "page");
    for (const r of detRequests) line(`  -> ${r.method} ${r.url} [${r.status === null ? "no status" : r.status}] cookies=${r.cookies.length}`);
    line(`  cards answered: ${deterministicCards.map((c) => c.desk).join(", ") || "none"}`);
    line("  plan shown on the page:");
    for (const l of String(detPlan).split("\n")) line(`      ${l}`);
    check(deterministicCards.length === 3, "one card per desk call in deterministic mode", `${deterministicCards.length} cards`);
    check(detRequests.filter((r) => /\/api\//.test(r.path)).length >= 3, "the page read each desk's public API directly");
    check(detRequests.every((r) => r.cookies.length === 0 || r.host === `127.0.0.1:${HUB.port}`), "the direct desk reads carried no cookies (credentials omitted)");
    check(hits(detPlan + JSON.stringify(deterministicCards)).length === 0, "no canary value in the deterministic plan or its cards", `hits: ${hits(detPlan).join(", ") || "0"}`);
    check(/shelter/i.test(detPlan) && /not checked|could not|no shelter|did not/i.test(detPlan), "the plan says what was not checked (the shelter desk gave no usable answer)");

    writeFileSync(path.join(OUT, "transcript.txt"), transcript.join("\n") + "\n");
    writeFileSync(path.join(OUT, "network.json"), JSON.stringify(requests, null, 2));
    line(`\nLEAK TEST (CHROME) SUMMARY: ${passed} PASS, ${failed} FAIL`);
    line(failed === 0 ? "LEAK TEST (CHROME) PASSED" : "LEAK TEST (CHROME) FAILED");
    line(`transcript, network list and card screenshots: ${path.relative(ROOT, OUT)}`);
    return failed === 0 ? 0 : 1;
  } catch (error) {
    console.error(`leak test (Chrome) could not finish: ${/** @type {Error} */ (error).stack || error}`);
    return 2;
  } finally {
    if (run) await run.close().catch(() => undefined);
    if (client) client.close();
    if (launcher) await launcher.stop();
    if (router) await router.close();
    for (const s of servers) s.close();
    rmSync(out, { recursive: true, force: true });
  }
}

process.exitCode = await main();

