#!/usr/bin/env node
// The landing page's one-click drill: open the hub at ?drill=<scenario>&start=1 in headless Chrome.
// The page must start the drill by itself, ask for one consent card per desk call, and show a plan
// marked DRILL. No model is used (the page's deterministic path), and the desks are the live ones.
//
//   node tests/hub/drill_start_check.mjs [--chrome <path>] [--agentic-web <path>]
//
// It serves the hub and the live hazard, shelter and care desks in this process, the same way the
// Chrome leak test does. Exit 0 pass, 1 fail, 2 could not run.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveChrome } from "../browser/chrome.mjs";
import { createLocalServer } from "../../tools/serve-local.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const AGENTIC = path.resolve(opt("--agentic-web") || path.join(ROOT, "..", "agentic-web"));
const CHROME_DIR = path.join(AGENTIC, "tests", "linking", "chrome");
const SCENARIO = process.argv.includes("--cyclone") ? "cyclone" : "flood";
const URL_TO_OPEN = `http://127.0.0.1:8794/?drill=${SCENARIO}&start=1`;
const DEVTOOLS_PORT = 9784;

const { ChromeLauncher } = await import(pathToFileURL(path.join(CHROME_DIR, "chrome_launcher.mjs")).href);
const { CdpClient } = await import(pathToFileURL(path.join(CHROME_DIR, "cdp_client.mjs")).href);
const { LinkCallRun } = await import(pathToFileURL(path.join(CHROME_DIR, "link_call_run.mjs")).href);
const { PageScripts } = await import(pathToFileURL(path.join(CHROME_DIR, "page_scripts.mjs")).href);

const PENDING_CARD = `(() => {
  const c = document.querySelector('[data-testid="consent-card"]:not([data-decision])');
  if (!c) return null;
  return JSON.stringify({ desk: c.dataset.desk });
})()`;
const ALLOW_PENDING = `document.querySelector('[data-testid="consent-card"]:not([data-decision]) [data-testid="consent-allow"]').click()`;

/**
 * @returns {Promise<number>}
 */
async function main() {
  let bin;
  try { bin = resolveChrome(args).path; } catch (error) { console.error(/** @type {Error} */ (error).message); return 2; }
  const out = mkdtempSync(path.join(tmpdir(), "lantern-drill-start-"));
  const servers = [
    createLocalServer(path.join(ROOT, "sites", "hazard-desk")).listen(8790, "127.0.0.1"),
    createLocalServer(path.join(ROOT, "sites", "shelter-desk")).listen(8792, "127.0.0.1"),
    createLocalServer(path.join(ROOT, "sites", "care-desk")).listen(8793, "127.0.0.1"),
    createLocalServer(path.join(ROOT, "sites", "hub")).listen(8794, "127.0.0.1"),
  ];
  let launcher = null;
  let client = null;
  let run = null;
  let failed = 0;
  /** @param {boolean} ok @param {string} label @param {string} [detail] */
  const check = (ok, label, detail = "") => {
    if (!ok) failed += 1;
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `\n        ${detail}` : ""}`);
  };
  try {
    await new Promise((r) => setTimeout(r, 300));
    launcher = new ChromeLauncher(bin, DEVTOOLS_PORT, path.join(out, "chrome-profile"), path.join(out, "chrome.log"));
    await launcher.start();
    client = await CdpClient.connect(DEVTOOLS_PORT);
    run = new LinkCallRun(client, "sk-test-not-a-real-key");
    console.log(`drill start, ${SCENARIO}: ${URL_TO_OPEN}`);
    await run.open(URL_TO_OPEN);
    await run.waitFor("Boolean(window.lanternHub && window.lanternHub.ready())", 20000, "the hub surface");
    const cards = [];
    const deadline = Date.now() + 120000;
    let done = false;
    while (Date.now() < deadline) {
      const pending = await run.evaluate(PENDING_CARD);
      if (pending) {
        cards.push(JSON.parse(pending).desk);
        await run.evaluate(ALLOW_PENDING);
        continue;
      }
      const plan = await run.evaluate("document.querySelector('#plan') ? document.querySelector('#plan').textContent : ''");
      if (cards.length >= 1 && plan && plan !== "No plan yet.") { done = true; break; }
      await CdpClient.sleep(150);
    }
    await CdpClient.sleep(300);
    const plan = String(await run.evaluate("document.querySelector('#plan') ? document.querySelector('#plan').textContent : ''"));
    const drillSelect = await run.evaluate("document.querySelector('#drill') ? document.querySelector('#drill').value : ''");
    const status = await run.evaluate("document.querySelector('#hub-status') ? document.querySelector('#hub-status').textContent : ''");
    console.log(`  cards answered: ${cards.join(", ") || "none"}`);
    console.log(`  drill selected on the page: ${drillSelect}`);
    console.log(`  status line: ${status}`);
    console.log("  plan (first lines):");
    for (const l of plan.split("\n").slice(0, 6)) console.log(`      ${l}`);
    check(done, "the drill started by itself, without a click on the page");
    // The first plan calls the desks its triage needs: flood, hazard and shelter (the sensor waits); cyclone adds care.
    const expected = SCENARIO === "flood" ? ["Lantern Hazard Desk", "Lantern Shelter Desk"] : ["Lantern Hazard Desk", "Lantern Shelter Desk", "Lantern Care Desk"];
    check(JSON.stringify(cards) === JSON.stringify(expected), "one consent card per desk the drill needs", `asked: ${cards.join(", ") || "none"}`);
    check(drillSelect === SCENARIO, `the page shows the ${SCENARIO} drill as selected`);
    check(/DRILL/.test(plan), "the plan is marked DRILL");
    return failed === 0 ? 0 : 1;
  } catch (error) {
    console.error(`drill start check could not finish: ${/** @type {Error} */ (error).message}`);
    return 2;
  } finally {
    if (run) await run.close().catch(() => undefined);
    if (client) client.close();
    if (launcher) await launcher.stop();
    for (const s of servers) s.close();
    rmSync(out, { recursive: true, force: true });
  }
}

process.exitCode = await main();
