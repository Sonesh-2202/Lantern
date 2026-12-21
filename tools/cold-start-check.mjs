#!/usr/bin/env node
// tools/cold-start-check.mjs: checks a live Lantern hub in a fresh headless Chrome profile
// with no API key, no cookies, and empty storage.
//
//   node tools/cold-start-check.mjs --hub https://lantern-hub.vercel.app
//   node tools/cold-start-check.mjs --env production
//   node tools/cold-start-check.mjs --env local
//
// Options:
//   --hub <url>            Hub origin URL (overrides --env)
//   --env <name>           local or production (reads config/environments/<name>.json; default production)
//   --chrome <path>        Chrome executable path
//   --agentic-web <path>   Path to challenge repo for CDP helpers (default ../agentic-web)
//   --timeout <ms>         Per-scenario timeout (default 45000)
//   --port <num>           DevTools debugging port (default 9798)
//
// Checks:
//   1. Cold landing load with no key, no cookies, and empty localStorage.
//   2. One-click flood drill (?drill=flood&start=1): 2 consent cards, plan marked DRILL.
//   3. One-click cyclone drill (?drill=cyclone&start=1): 3 consent cards, plan marked DRILL.
//   4. Deterministic fallback when /api/llm/* returns HTTP 503 (simulated via CDP Fetch interception):
//      status stays in deterministic rules-only mode and flood drill still completes with 2 cards.
//
// Exit 0 pass, 1 fail, 2 could not run.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveChrome } from "../tests/browser/chrome.mjs";
import { loadEnvironment, ROOT } from "./gen-config.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const envName = opt("--env", "production");
const hubOverride = opt("--hub", "");
const agenticWeb = path.resolve(opt("--agentic-web", path.join(ROOT, "..", "agentic-web")));
const timeoutMs = Number(opt("--timeout", "45000"));
const devtoolsPort = Number(opt("--port", "9798"));

const EXPECTED_CARDS = Object.freeze({
  flood: ["Lantern Hazard Desk", "Lantern Shelter Desk"],
  cyclone: ["Lantern Hazard Desk", "Lantern Shelter Desk", "Lantern Care Desk"],
});

const PENDING_CARD = `(() => {
  const c = document.querySelector('[data-testid="consent-card"]:not([data-decision])');
  if (!c) return null;
  return c.dataset.desk || "unknown";
})()`;
const ALLOW_PENDING = `(() => {
  const btn = document.querySelector('[data-testid="consent-card"]:not([data-decision]) [data-testid="consent-allow"]');
  if (btn) btn.click();
  return Boolean(btn);
})()`;

/**
 * Resolve the target hub origin URL.
 * @returns {string}
 */
function resolveHubOrigin() {
  if (hubOverride) {
    const u = new URL(hubOverride);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new Error(`--hub must start with http:// or https://, got ${hubOverride}`);
    }
    return u.origin;
  }
  if (envName !== "local" && envName !== "production") {
    throw new Error(`--env must be local or production, got ${envName}`);
  }
  const envPath = path.join(ROOT, "config", "environments", `${envName}.json`);
  const env = loadEnvironment(readFileSync(envPath, "utf8"), envName);
  return env.hub.origin;
}

/**
 * @param {any} client
 * @param {string} sid
 * @param {string} expr
 */
async function evalJson(client, sid, expr) {
  const res = await client.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || "Runtime evaluation failed");
  return res.result?.value;
}

/**
 * @param {any} client
 * @param {string} sid
 * @param {string} expr
 * @param {number} ms
 * @param {any} CdpClient
 */
async function waitForExpr(client, sid, expr, ms, CdpClient) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await evalJson(client, sid, expr).catch(() => false);
    if (value) return value;
    await CdpClient.sleep(150);
  }
  throw new Error(`Timed out waiting for: ${expr}`);
}

/**
 * Clear cookies, cache, and storage for the hub origin.
 * @param {any} client
 * @param {string} sid
 * @param {string} origin
 */
async function resetBrowserState(client, sid, origin) {
  await client.send("Network.clearBrowserCookies", {}, sid);
  await client.send("Network.clearBrowserCache", {}, sid);
  await client.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" }, sid).catch(() => undefined);
}

/**
 * Run one one-click drill scenario and return observed consent cards and plan text.
 * @param {any} client
 * @param {string} sid
 * @param {string} hubOrigin
 * @param {"flood" | "cyclone"} scenario
 * @param {any} CdpClient
 */
async function runDrill(client, sid, hubOrigin, scenario, CdpClient) {
  await resetBrowserState(client, sid, hubOrigin);
  await client.send("Page.navigate", { url: `${hubOrigin}/?drill=${scenario}&start=1` }, sid);
  await waitForExpr(client, sid, "Boolean(window.lanternHub && window.lanternHub.ready())", timeoutMs, CdpClient);

  const cards = [];
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const desk = await evalJson(client, sid, PENDING_CARD);
    if (desk) {
      cards.push(String(desk));
      await evalJson(client, sid, ALLOW_PENDING);
      await CdpClient.sleep(200);
      continue;
    }
    const plan = String(await evalJson(client, sid, "document.querySelector('#plan')?.textContent || ''"));
    if (cards.length >= EXPECTED_CARDS[scenario].length && plan && plan !== "No plan yet.") {
      break;
    }
    await CdpClient.sleep(150);
  }

  const state = await evalJson(
    client,
    sid,
    `({
      plan: document.querySelector('#plan')?.textContent || '',
      drill: document.querySelector('#drill')?.value || '',
      statusText: document.querySelector('#hub-status')?.textContent || '',
      statusMode: document.querySelector('#hub-status')?.dataset?.mode || '',
      statusState: document.querySelector('#hub-status')?.dataset?.state || '',
      sessionMode: (() => {
        const m = window.lanternHub?.mode?.();
        return typeof m === "string" ? m : (m?.active || m?.mode || "");
      })(),
      cookie: document.cookie,
      storageKeys: Object.keys(localStorage),
    })`
  );
  return { cards, ...state };
}

/**
 * Verify clean cold-start state: no cookies and no saved API key.
 * @param {{cookie: string, storageKeys: string[]}} state
 */
function hasNoKeyOrCookie(state) {
  const keyLike = state.storageKeys.filter((k) => /key|token|secret|byok|otari|openai|router/i.test(k));
  return state.cookie === "" && keyLike.length === 0;
}

async function main() {
  let hubOrigin;
  let chromeBin;
  const chromeDir = path.join(agenticWeb, "tests", "linking", "chrome");
  try {
    hubOrigin = resolveHubOrigin();
    chromeBin = resolveChrome(args).path;
    if (!existsSync(path.join(chromeDir, "chrome_launcher.mjs")) || !existsSync(path.join(chromeDir, "cdp_client.mjs"))) {
      throw new Error(`CDP helpers not found under ${chromeDir}. Pass --agentic-web <path>.`);
    }
  } catch (error) {
    console.error(`cold-start-check cannot run: ${/** @type {Error} */ (error).message}`);
    return 2;
  }

  const { ChromeLauncher } = await import(pathToFileURL(path.join(chromeDir, "chrome_launcher.mjs")).href);
  const { CdpClient } = await import(pathToFileURL(path.join(chromeDir, "cdp_client.mjs")).href);

  const tmp = mkdtempSync(path.join(tmpdir(), "lantern-cold-start-"));
  let launcher = null;
  let client = null;
  let failed = 0;
  /** @type {string[]} */
  const consoleErrors = [];
  let intercept503 = false;
  let interceptedCount = 0;

  /**
   * @param {boolean} ok
   * @param {string} label
   * @param {string} [detail]
   */
  const check = (ok, label, detail = "") => {
    if (!ok) failed += 1;
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  };

  const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(hubOrigin);
  class OnlineChromeLauncher extends ChromeLauncher {
    flags() {
      return super.flags().filter(
        (flag) => !flag.startsWith("--proxy-server=") && !flag.startsWith("--host-resolver-rules=")
      );
    }
  }
  const Launcher = isLoopback ? ChromeLauncher : OnlineChromeLauncher;

  console.log(`cold-start check: ${hubOrigin}`);
  try {
    launcher = new Launcher(chromeBin, devtoolsPort, path.join(tmp, "profile"), path.join(tmp, "chrome.log"));
    await launcher.start();
    client = await CdpClient.connect(devtoolsPort);
    const { targetId } = await client.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: sid } = await client.send("Target.attachToTarget", { targetId, flatten: true });

    await client.send("Page.enable", {}, sid);
    await client.send("Network.enable", {}, sid);
    await client.send("Runtime.enable", {}, sid);
    await client.send("Fetch.enable", {
      patterns: [
        { urlPattern: `${hubOrigin}/api/llm/*`, requestStage: "Request" },
      ],
    }, sid);

    client.onEvent((msg) => {
      if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        const text = (msg.params.args || []).map((a) => a.value || a.description || "").join(" ");
        // Ignore the synthetic 503 network log when testing the 503 fallback itself.
        if (intercept503 && /503|Failed to load resource/i.test(text)) return;
        consoleErrors.push(text);
      } else if (msg.method === "Fetch.requestPaused") {
        const { requestId, request } = msg.params;
        if (!intercept503) {
          client.send("Fetch.continueRequest", { requestId }, sid).catch(() => undefined);
          return;
        }
        interceptedCount += 1;
        const body = "The demo model is not reachable right now.";
        client.send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 503,
          responsePhrase: "Service Unavailable",
          responseHeaders: [
            { name: "Content-Type", value: "text/plain; charset=utf-8" },
            { name: "Cache-Control", value: "no-store" },
          ],
          body: Buffer.from(body, "utf8").toString("base64"),
        }, sid).catch(() => undefined);
      }
    });

    // 1. Cold landing load
    console.log("\n== 1. Cold landing (no key, no cookies)");
    await resetBrowserState(client, sid, hubOrigin);
    await client.send("Page.navigate", { url: `${hubOrigin}/` }, sid);
    await waitForExpr(client, sid, "Boolean(window.lanternHub && window.lanternHub.ready())", timeoutMs, CdpClient);
    const landing = await evalJson(
      client,
      sid,
      `({
        statusMode: document.querySelector('#hub-status')?.dataset?.mode || '',
        statusState: document.querySelector('#hub-status')?.dataset?.state || '',
        statusText: document.querySelector('#hub-status')?.textContent || '',
        cookie: document.cookie,
        storageKeys: Object.keys(localStorage),
      })`
    );
    check(hasNoKeyOrCookie(landing), "no cookies and no stored API key on landing", `keys=${JSON.stringify(landing.storageKeys)}`);
    check(landing.statusText.length > 0 && landing.statusMode !== "", "hub status line rendered", `${landing.statusMode}/${landing.statusState}`);

    // 2. Flood drill
    console.log("\n== 2. Flood drill (?drill=flood&start=1)");
    const flood = await runDrill(client, sid, hubOrigin, "flood", CdpClient);
    check(hasNoKeyOrCookie(flood), "flood drill runs with no cookies and no stored API key");
    check(JSON.stringify(flood.cards) === JSON.stringify(EXPECTED_CARDS.flood), "flood drill asked 2 consent cards in order", flood.cards.join(", ") || "none");
    check(/DRILL/.test(flood.plan), "flood drill plan carries DRILL marker");
    check(flood.drill === "flood", "flood drill selector reflects flood", flood.drill);

    // 3. Cyclone drill
    console.log("\n== 3. Cyclone drill (?drill=cyclone&start=1)");
    const cyclone = await runDrill(client, sid, hubOrigin, "cyclone", CdpClient);
    check(hasNoKeyOrCookie(cyclone), "cyclone drill runs with no cookies and no stored API key");
    check(JSON.stringify(cyclone.cards) === JSON.stringify(EXPECTED_CARDS.cyclone), "cyclone drill asked 3 consent cards in order", cyclone.cards.join(", ") || "none");
    check(/DRILL/.test(cyclone.plan), "cyclone drill plan carries DRILL marker");
    check(cyclone.drill === "cyclone", "cyclone drill selector reflects cyclone", cyclone.drill);

    // 4. Deterministic fallback when proxy returns 503
    console.log("\n== 4. Proxy 503 deterministic fallback");
    intercept503 = true;
    interceptedCount = 0;
    const fallback = await runDrill(client, sid, hubOrigin, "flood", CdpClient);
    const chatStatus = await evalJson(
      client,
      sid,
      `fetch(${JSON.stringify(`${hubOrigin}/api/llm/chat/completions`)}, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'ping' }] }),
      }).then(async (r) => ({ status: r.status, text: await r.text() }))`
    );
    intercept503 = false;

    check(interceptedCount >= 2, "proxy status and chat routes intercepted with 503", `intercepted=${interceptedCount}`);
    check(chatStatus.status === 503 && /not reachable/i.test(chatStatus.text), "POST /api/llm/chat/completions returned 503 plain text", `${chatStatus.status}`);
    const degradedDisplay = fallback.statusMode === "deterministic" || fallback.statusMode === "unavailable";
    check(
      fallback.sessionMode === "deterministic" && degradedDisplay && /by rules/i.test(fallback.statusText),
      "hub fell back to deterministic mode on proxy 503",
      `sessionMode=${fallback.sessionMode}, displayMode=${fallback.statusMode}, state=${fallback.statusState}`
    );
    check(JSON.stringify(fallback.cards) === JSON.stringify(EXPECTED_CARDS.flood) && /DRILL/.test(fallback.plan), "flood drill still completed cleanly under proxy 503", fallback.cards.join(", ") || "none");
    check(consoleErrors.length === 0, "zero unexpected console errors", consoleErrors.length ? consoleErrors.join(" | ") : "0 errors");

    console.log(`\nCOLD-START RESULT: ${failed === 0 ? "PASS" : "FAIL"} (${failed} failure(s))`);
    return failed === 0 ? 0 : 1;
  } catch (error) {
    console.error(`cold-start-check failed: ${/** @type {Error} */ (error).message}`);
    return 1;
  } finally {
    if (client) client.close();
    if (launcher) await launcher.stop();
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main();
}

export { main };
