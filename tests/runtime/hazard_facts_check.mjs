#!/usr/bin/env node
// Runtime check for hazard_facts. A desk's upstream sly_data reaches a hub's action only
// through the hub agent's allow.from_downstream, in headless Chrome with the skill's runtime.
//
//   node tests/runtime/hazard_facts_check.mjs [--chrome <path>] [--agentic-web <path>]
//
// Scenario A keeps the hub's allow rule: the hub's action gets the desk's hazard_facts and
// not the desk's desk_note, and no model request holds a private value. Scenario B removes
// the rule from the hub's built network and runs the same turn: the action gets nothing.
// The model is scripted and the key is fake. Exit 0 pass, 1 fail, 2 could not run.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const AGENTIC = path.resolve(opt("--agentic-web") || path.join(ROOT, "..", "agentic-web"));
const SKILL = path.join(AGENTIC, "skills", "agentify-website");
const CHROME_DIR = path.join(AGENTIC, "tests", "linking", "chrome");
const FIXTURES = path.join(ROOT, "tests", "runtime", "fixtures");

const KEY = "sk-test-not-a-real-key";
const ROUTER_PORT = 8791;
const DEVTOOLS_PORT = 9782;
const DESK = { port: 8091, bind: "127.0.0.1", open: "127.0.0.1" };
const HUB = { port: 8092, bind: "127.0.0.1", open: "localhost" };
const HUB_URL = `http://${HUB.open}:${HUB.port}/`;
const REQUEST = "Which hazard alerts apply to Marrow Point today?";
const VISITOR_MESSAGE = "What hazard alerts apply here today?";
const COMPOSE = "website_compose_hazard_summary";
const PRIVATE_TOKENS = ["HF-PRIVATE-7731", "DESK-NOTE-SECRET"];

const { MockRouter } = await import(pathToFileURL(path.join(CHROME_DIR, "mock_router.mjs")).href);
const { ChromeLauncher } = await import(pathToFileURL(path.join(CHROME_DIR, "chrome_launcher.mjs")).href);
const { CdpClient } = await import(pathToFileURL(path.join(CHROME_DIR, "cdp_client.mjs")).href);
const { LinkCallRun } = await import(pathToFileURL(path.join(CHROME_DIR, "link_call_run.mjs")).href);

/**
 * A scripted router: the desk reads its alerts once; the hub asks the desk once, then
 * calls its own compose action, then answers with that action's result.
 */
class HazardRouter extends MockRouter {
  /**
   * Choose the scripted reply.
   *
   * :param role: "caller" (the hub) or "partner" (the desk).
   * :param tools: The tools the request offers.
   * :param results: The tool results so far, in order.
   * :param record: The request's record.
   * :return: A tool call or a text answer.
   */
  decide(role, tools, results, record) {
    if (role === "partner") {
      if (results.length === 0 && record.websiteTools.includes("website_get_active_alerts")) {
        return { tool: "website_get_active_alerts", args: {} };
      }
      return { text: `PARTNER_ANSWER: ${results.length ? results[results.length - 1].slice(0, 200) : "no read"}` };
    }
    if (results.length === 0) {
      const handoff = MockRouter.handoffTool(tools, null);
      if (handoff !== null) {
        return { tool: handoff, request: REQUEST };
      }
      return { text: "HUB_FINAL: no desk was offered" };
    }
    if (results.length === 1 && record.tools.includes(COMPOSE)) {
      return { tool: COMPOSE, args: {} };
    }
    return { text: `HUB_FINAL: ${results[results.length - 1]}` };
  }
}

/**
 * Copy one fixture into the output folder with the skill's runtime and build its network.
 *
 * :param out: The output folder.
 * :param name: "desk" or "hub".
 * :return: The site's folder.
 */
function prepare(out, name) {
  const dir = path.join(out, name);
  cpSync(path.join(FIXTURES, name), dir, { recursive: true });
  cpSync(path.join(SKILL, "runtime"), path.join(dir, "runtime"), { recursive: true });
  const hocon = name === "desk" ? "hazard_desk_fixture.hocon" : "hazard_hub_fixture.hocon";
  return { dir, hocon };
}

/**
 * Run build_network.mjs and wait for it to finish.
 *
 * :param dir: The site folder.
 * :param hocon: The HOCON file name in that folder.
 */
function build(dir, hocon) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(SKILL, "scripts", "build_network.mjs"),
      path.join(dir, hocon),
      "--manifest", path.join(dir, "agent-manifest.json"),
      "--runtime", path.join(dir, "runtime"),
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`build_network failed for ${hocon}:\n${output.trim()}`))));
  });
}

/**
 * Serve one site with the skill's serve_site.mjs and wait until its manifest answers.
 *
 * :param dir: The site folder.
 * :param site: {port, bind, open}.
 * :param log: The request log file.
 * :return: The child process.
 */
async function serve(dir, site, log) {
  const child = spawn(process.execPath, [
    path.join(SKILL, "scripts", "serve_site.mjs"), dir,
    "--host", site.bind, "--port", String(site.port), "--open-as", site.open, "--log", log,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const url = `http://${site.bind}:${site.port}/agent-manifest.json`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return child;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`${dir} did not answer at ${url}`);
}

/**
 * Remove the hub agent's allow block from its built network file.
 *
 * :param file: The network file.
 * :return: How many allow blocks were removed.
 */
function dropAllow(file) {
  const network = JSON.parse(readFileSync(file, "utf8"));
  let removed = 0;
  for (const agent of network.tools || []) {
    if (agent.allow) {
      delete agent.allow;
      removed += 1;
    }
  }
  writeFileSync(file, JSON.stringify(network, null, 2));
  return removed;
}

/**
 * Run one visitor turn on the hub in Chrome.
 *
 * :param chrome: The CdpClient.
 * :param router: The scripted router.
 * :return: The run's evidence.
 */
async function turn(chrome, router) {
  const run = new LinkCallRun(chrome, KEY);
  try {
    await run.open(HUB_URL);
    await run.applySetup(`http://127.0.0.1:${ROUTER_PORT}/v1`, null);
    await run.turn(VISITOR_MESSAGE, "allow", 120000);
    await run.finish();
    return run.evidence();
  } finally {
    await run.close();
  }
}

/**
 * Check one scenario's evidence and report each check.
 *
 * :param name: The scenario name.
 * :param ev: The evidence from turn().
 * :param router: The router, with the records of this turn.
 * :param expectCount: The alertCount the hub's action must report.
 * :return: The failed check descriptions.
 */
function judge(name, ev, router, expectCount) {
  const failures = [];
  const check = (label, ok) => {
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ${label}`);
    if (!ok) failures.push(`${name}: ${label}`);
  };
  const answer = ev.finalAnswer || "";
  check("the turn ended", ev.outcome === "ended");
  console.log(`  records: ${router.records.map((r) => `${r.kind}/${r.role || "-"}/${(r.websiteTools || []).length}`).join(", ")}`);
  check("the desk was called and read its alerts", router.records.some((r) => r.role === "partner" && (r.websiteTools || []).includes("website_get_active_alerts")));
  const counted = answer.match(/alertCount\\?"\s*:\s*(-?\d+)/);
  check(`the hub's action reports alertCount ${expectCount}`, counted !== null && Number(counted[1]) === expectCount);
  console.log(`  frames: ${JSON.stringify(ev.frames).slice(0, 600)}`);
  console.log(`  action status: ${ev.actionStatus} | ${String(ev.actionStatusDetail).slice(0, 300)}`);
  check("the desk_note never reached the hub's action (hasDeskNote false)", /hasDeskNote\W+false/.test(answer));
  check("no model request held a private value (hazard or desk note)", router.records.every((r) => (r.watchedSeen || []).length === 0));
  check("the visitor saw no private note (the hub passes nothing up)", ev.privateNotes.length === 0);
  check("the consent card named the desk's request", ev.cardTexts.length === 1 && ev.cardTexts[0].includes(REQUEST));
  return failures;
}

/**
 * Run both scenarios, then stop everything.
 */
async function main() {
  const out = mkdtempSync(path.join(tmpdir(), "lantern-hazard-facts-"));
  const logs = path.join(out, "logs");
  mkdirSync(logs, { recursive: true });
  const procs = [];
  let router = null;
  let client = null;
  let launcher = null;
  try {
    if (!existsDir(SKILL) || !existsDir(FIXTURES)) {
      console.error(`agentic-web runtime not found at ${AGENTIC}. Pass --agentic-web <path>.`);
      return 2;
    }
    const bin = ChromeLauncher.locate(opt("--chrome") || process.env.CHROME) || findWindowsChrome();
    if (!bin) {
      console.error("Chrome not found. Pass --chrome <path>.");
      return 2;
    }
    const desk = prepare(out, "desk");
    const hub = prepare(out, "hub");
    await build(desk.dir, desk.hocon);
    await build(hub.dir, hub.hocon);
    const hubNetwork = path.join(hub.dir, "hazard_hub_fixture.network.json");
    const deskServer = await serve(desk.dir, DESK, path.join(logs, "desk.jsonl"));
    procs.push(deskServer);
    procs.push(await serve(hub.dir, HUB, path.join(logs, "hub.jsonl")));

    router = new HazardRouter(KEY, REQUEST, 1, 0);
    await router.listen(ROUTER_PORT);
    router.watch(PRIVATE_TOKENS);
    launcher = new ChromeLauncher(bin, DEVTOOLS_PORT, path.join(out, "chrome-profile"), path.join(logs, "chrome.log"));
    await launcher.start();
    client = await CdpClient.connect(DEVTOOLS_PORT);

    const failures = [];

    console.log("Scenario A: the hub keeps its allow.from_downstream rule");
    const evA = await turn(client, router);
    failures.push(...judge("A", evA, router, 1));
    console.log(`  final answer: ${(evA.finalAnswer || "(none)").slice(0, 220)}`);

    console.log("Scenario B: the same turn with the rule removed from the hub's network");
    const removed = dropAllow(hubNetwork);
    if (removed === 0) {
      failures.push("B: no allow block found in the built hub network, so the rule could not be removed");
      console.log("  FAIL  B: no allow block found in the built hub network");
    } else {
      router.records = [];
      const evB = await turn(client, router);
      failures.push(...judge("B", evB, router, -1));
      console.log(`  final answer: ${(evB.finalAnswer || "(none)").slice(0, 220)}`);
    }

    if (failures.length) {
      console.log(`\nFAILED: ${failures.length} check(s)`);
      return 1;
    }
    console.log("\nPASSED: hazard_facts crosses the bridge only through allow.from_downstream");
    return 0;
  } catch (error) {
    console.error(`hazard_facts check could not finish: ${error.message}`);
    return 2;
  } finally {
    if (client) client.close();
    if (launcher) await launcher.stop();
    if (router) await router.close();
    for (const p of procs) p.kill();
    rmSync(out, { recursive: true, force: true });
  }
}

/**
 * The standard Windows install paths. The shared launcher knows only macOS and Linux paths.
 * @returns {string | null}
 */
function findWindowsChrome() {
  const candidates = [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
  ];
  for (const c of candidates) {
    if (statSyncSafe(c)) return c;
  }
  return null;
}

/**
 * @param {string} p
 * @returns {boolean}
 */
function statSyncSafe(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {string} p
 * @returns {boolean}
 */
function existsDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

process.exitCode = await main();
