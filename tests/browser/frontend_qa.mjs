#!/usr/bin/env node
// Phase F3 comprehensive browser QA, accessibility (axe-core), responsive, dark-mode,
// reduced-motion, E2E drill, UI canary leak check, and Devpost screenshot capture.
//
// Zero external hosts: axe-core is injected from frontend/node_modules/axe-core/axe.min.js.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveChrome } from "./chrome.mjs";
import { createLocalServer } from "../../tools/serve-local.mjs";
import { richHousehold } from "../../packages/core/test/helpers.mjs";
import { CANARIES } from "../hub/harness.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const AGENTIC = path.resolve(path.join(ROOT, "..", "agentic-web"));
const CHROME_DIR = path.join(AGENTIC, "tests", "linking", "chrome");
const AXE_SRC = readFileSync(path.join(ROOT, "frontend", "node_modules", "axe-core", "axe.min.js"), "utf8");
const OUT = path.join(ROOT, "dist", "devpost-screens");
const DEVTOOLS_PORT = 9795;

const { ChromeLauncher } = await import(pathToFileURL(path.join(CHROME_DIR, "chrome_launcher.mjs")).href);
const { CdpClient } = await import(pathToFileURL(path.join(CHROME_DIR, "cdp_client.mjs")).href);

const ALLOWED_HOSTS = new Set(["127.0.0.1:8794", "localhost:8790", "localhost:8792", "localhost:8793", "127.0.0.1:8790", "127.0.0.1:8792", "127.0.0.1:8793"]);
const results = [];
let failed = 0;

function check(ok, label, detail = "") {
  if (!ok) failed += 1;
  results.push({ ok, label, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
}

async function waitForExpr(client, sessionId, expr, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const res = await client.send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId);
    if (res.result?.value) return res.result.value;
    await CdpClient.sleep(120);
  }
  throw new Error(`Timed out waiting for: ${expr}`);
}

async function evalJson(client, sessionId, expr) {
  const res = await client.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  return res.result?.value;
}

async function shot(client, sessionId, name, fullPage = false) {
  const res = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage }, sessionId);
  const buf = Buffer.from(res.data, "base64");
  writeFileSync(path.join(OUT, name), buf);
  return buf.length;
}

async function runAxe(client, sessionId, label) {
  await evalJson(client, sessionId, AXE_SRC);
  const violations = await evalJson(
    client,
    sessionId,
    `(async () => {
      const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, targets: v.nodes.slice(0, 3).map(n => n.target.join(' ')) }));
    })()`
  );
  const serious = (violations || []).filter((v) => v.impact === "serious" || v.impact === "critical");
  check(
    serious.length === 0,
    `axe-core WCAG 2.2 AA (${label})`,
    serious.length ? JSON.stringify(serious) : `${(violations || []).length} minor/moderate, 0 serious/critical`
  );
  return violations || [];
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const tmp = mkdtempSync(path.join(tmpdir(), "lantern-f3-qa-"));
  const bin = resolveChrome([]).path;
  const servers = [
    createLocalServer(path.join(ROOT, "sites", "hazard-desk")).listen(8790, "127.0.0.1"),
    createLocalServer(path.join(ROOT, "sites", "shelter-desk")).listen(8792, "127.0.0.1"),
    createLocalServer(path.join(ROOT, "sites", "care-desk")).listen(8793, "127.0.0.1"),
    createLocalServer(path.join(ROOT, "sites", "hub")).listen(8794, "127.0.0.1"),
  ];
  let launcher = null;
  let client = null;
  const hostsSeen = new Set();
  const consoleErrors = [];
  const report = { viewports: {}, axe: {}, fonts: [], requests: 0, externalHosts: [], consoleErrors: [], canaryHits: [] };

  try {
    await CdpClient.sleep(300);
    launcher = new ChromeLauncher(bin, DEVTOOLS_PORT, path.join(tmp, "profile"), path.join(tmp, "chrome.log"));
    await launcher.start();
    client = await CdpClient.connect(DEVTOOLS_PORT);
    const target = await client.send("Target.createTarget", { url: "about:blank" });
    const sessionId = (await client.send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;

    await client.send("Page.enable", {}, sessionId);
    await client.send("Network.enable", {}, sessionId);
    await client.send("Runtime.enable", {}, sessionId);

    client.onEvent((msg) => {
      if (msg.method === "Network.requestWillBeSent") {
        try {
          const u = new URL(msg.params.request.url);
          if (u.protocol === "http:" || u.protocol === "https:") hostsSeen.add(u.host);
          report.requests += 1;
        } catch {
          /* ignore data: / blob: */
        }
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        consoleErrors.push((msg.params.args || []).map((a) => a.value || a.description || "").join(" "));
      }
    });

    console.log("== 1. Landing & Hub responsive + theme + reduced motion");
    await client.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false }, sessionId);
    await client.send("Page.navigate", { url: "http://127.0.0.1:8794/" }, sessionId);
    await waitForExpr(client, sessionId, "Boolean(window.lanternHub && window.lanternHub.ready())", 15000);
    await CdpClient.sleep(700);

    // Wait for fonts & initial runtime idle boot, then check fonts
    await waitForExpr(client, sessionId, "Boolean(document.querySelector('#ns-newchat'))", 10000).catch(() => undefined);
    await CdpClient.sleep(400);
    const loadedFonts = await evalJson(
      client,
      sessionId,
      `document.fonts.ready.then(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ':' + f.weight))`
    );
    report.fonts = [...new Set(loadedFonts || [])];
    check(report.fonts.some((f) => /Atkinson Hyperlegible Next/.test(f)), "self-hosted Atkinson font loaded", report.fonts.join(", "));

    // Desktop light screenshot (above-the-fold hero + full page)
    await evalJson(client, sessionId, `document.documentElement.dataset.theme = 'light'; true;`);
    await CdpClient.sleep(200);
    await shot(client, sessionId, "01-landing-desktop-light.png", false);
    await shot(client, sessionId, "01b-landing-desktop-light-full.png", true);
    report.axe.desktopLight = await runAxe(client, sessionId, "desktop light");

    // Touch target check (>= 44px on primary controls)
    const smallTargets = await evalJson(
      client,
      sessionId,
      `[...document.querySelectorAll('header a, header button, header select, main .btn, main input[type="number"], main select, main textarea')]
        .filter(el => el.offsetParent !== null)
        .map(el => ({ text: (el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) }))
        .filter(x => x.h < 44)`
    );
    check(smallTargets.length === 0, "all primary interactive targets >= 44 px", smallTargets.length ? JSON.stringify(smallTargets) : "0 undersized");

    // Desktop dark + reduced motion
    await client.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "dark" }] }, sessionId);
    await evalJson(client, sessionId, `document.documentElement.dataset.theme = 'dark'; true;`);
    await CdpClient.sleep(250);
    await shot(client, sessionId, "02-landing-desktop-dark.png", false);
    report.axe.desktopDark = await runAxe(client, sessionId, "desktop dark");

    // 768px tablet
    await client.send("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: false }, sessionId);
    await evalJson(client, sessionId, `document.documentElement.dataset.theme = 'light'; true;`);
    await CdpClient.sleep(200);
    const over768 = await evalJson(client, sessionId, `({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth })`);
    report.viewports["768"] = over768;
    check(over768.scroll <= over768.inner + 1, "no horizontal overflow at 768 px", `${over768.scroll}/${over768.inner}`);
    await shot(client, sessionId, "03-landing-tablet-768.png", false);

    // 360px mobile
    await client.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true }, sessionId);
    await CdpClient.sleep(200);
    const over360 = await evalJson(client, sessionId, `({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth })`);
    report.viewports["360"] = over360;
    check(over360.scroll <= over360.inner + 1, "no horizontal overflow at 360 px", `${over360.scroll}/${over360.inner}`);
    await shot(client, sessionId, "04-landing-mobile-360.png", false);

    // Reset to 1280 light with reduced motion off? Keep instant scroll for crisp screenshot framing!
    await client.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false }, sessionId);
    await client.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] }, sessionId);

    console.log("\n== 2. Flood drill E2E (?drill=flood&start=1)");
    await client.send("Page.navigate", { url: "http://127.0.0.1:8794/?drill=flood&start=1" }, sessionId);
    await waitForExpr(client, sessionId, "Boolean(window.lanternHub && window.lanternHub.ready())", 15000);
    await evalJson(client, sessionId, `document.documentElement.dataset.theme = 'light'; true;`);
    let floodCards = 0;
    const endFlood = Date.now() + 30000;
    while (Date.now() < endFlood) {
      const hasPending = await evalJson(client, sessionId, `Boolean(document.querySelector('[data-testid="consent-card"]:not([data-decision])'))`);
      if (hasPending) {
        floodCards += 1;
        await evalJson(client, sessionId, `(() => { const el = document.querySelector('[data-testid="consent-card"]:not([data-decision])'); if (el) { const y = el.getBoundingClientRect().top + window.scrollY - 120; window.scrollTo(0, Math.max(0, y)); } return true; })()`);
        await CdpClient.sleep(250);
        if (floodCards === 1) await shot(client, sessionId, "05-consent-card.png", false);
        await evalJson(client, sessionId, `document.querySelector('[data-testid="consent-card"]:not([data-decision]) [data-testid="consent-allow"]').click(); true;`);
        await CdpClient.sleep(250);
        continue;
      }
      const plan = await evalJson(client, sessionId, `document.querySelector('#plan')?.textContent || ''`);
      if (floodCards >= 2 && /DRILL/.test(plan)) break;
      await CdpClient.sleep(150);
    }
    const floodPlan = await evalJson(client, sessionId, `document.querySelector('#plan')?.textContent || ''`);
    check(floodCards === 2, "flood drill showed 2 consent cards", `${floodCards}`);
    check(/DRILL/.test(floodPlan), "flood drill plan carries DRILL marker");
    await evalJson(client, sessionId, `(() => { const el = document.querySelector('#plan-heading'); if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 100)); return true; })()`);
    await CdpClient.sleep(250);
    await shot(client, sessionId, "06-hub-plan-schematic.png", false);
    await evalJson(client, sessionId, `(() => { const el = document.querySelector('#ledger'); if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 80)); return true; })()`);
    await CdpClient.sleep(250);
    await shot(client, sessionId, "07-ledger.png", false);

    console.log("\n== 3. Cyclone drill E2E (?drill=cyclone&start=1)");
    await client.send("Page.navigate", { url: "http://127.0.0.1:8794/?drill=cyclone&start=1" }, sessionId);
    await waitForExpr(client, sessionId, "Boolean(window.lanternHub && window.lanternHub.ready())", 15000);
    let cycCards = 0;
    const endCyc = Date.now() + 30000;
    while (Date.now() < endCyc) {
      const hasPending = await evalJson(client, sessionId, `Boolean(document.querySelector('[data-testid="consent-card"]:not([data-decision])'))`);
      if (hasPending) {
        cycCards += 1;
        await evalJson(client, sessionId, `document.querySelector('[data-testid="consent-card"]:not([data-decision]) [data-testid="consent-allow"]').click(); true;`);
        await CdpClient.sleep(250);
        continue;
      }
      const plan = await evalJson(client, sessionId, `document.querySelector('#plan')?.textContent || ''`);
      if (cycCards >= 3 && /DRILL/.test(plan)) break;
      await CdpClient.sleep(150);
    }
    check(cycCards === 3, "cyclone drill showed 3 consent cards", `${cycCards}`);

    console.log("\n== 4. UI DOM canary leak channel");
    const hh = richHousehold();
    await evalJson(client, sessionId, `window.lanternHub.setHousehold(${JSON.stringify(hh)}); true;`);
    await evalJson(client, sessionId, `window.__uiPlanDone = false; window.lanternHub.plan('Water is rising in our street and the power is out.').then(() => { window.__uiPlanDone = true; }); true;`);
    const endLeak = Date.now() + 30000;
    while (Date.now() < endLeak) {
      const hasPending = await evalJson(client, sessionId, `Boolean(document.querySelector('[data-testid="consent-card"]:not([data-decision])'))`);
      if (hasPending) {
        await evalJson(client, sessionId, `document.querySelector('[data-testid="consent-card"]:not([data-decision]) [data-testid="consent-allow"]').click(); true;`);
        await CdpClient.sleep(150);
        continue;
      }
      if (await evalJson(client, sessionId, `window.__uiPlanDone === true`)) break;
      await CdpClient.sleep(150);
    }
    const domText = await evalJson(
      client,
      sessionId,
      `[document.querySelector('#plan')?.innerText || '', document.querySelector('#hub-cards')?.innerText || '', document.querySelector('#ledger')?.innerText || ''].join('\\n')`
    );
    const hits = CANARIES.filter((c) => String(domText).toLowerCase().includes(c.toLowerCase()));
    report.canaryHits = hits;
    check(hits.length === 0, "UI DOM leak channel: 0 canary values in plan, cards, and ledger", hits.length ? hits.join(", ") : "0 hits");

    console.log("\n== 5. Restyled desk pages + axe-core");
    for (const [name, url] of [
      ["hazard-desk", "http://127.0.0.1:8790/"],
      ["shelter-desk", "http://127.0.0.1:8792/"],
      ["care-desk", "http://127.0.0.1:8793/"],
    ]) {
      await client.send("Page.navigate", { url }, sessionId);
      await CdpClient.sleep(500);
      await shot(client, sessionId, `08-${name}.png`, false);
      report.axe[name] = await runAxe(client, sessionId, name);
    }

    const external = [...hostsSeen].filter((h) => !ALLOWED_HOSTS.has(h));
    report.externalHosts = external;
    report.consoleErrors = consoleErrors;
    check(external.length === 0, "zero requests to external hosts", external.length ? external.join(", ") : `${hostsSeen.size} local host(s)`);
    check(consoleErrors.length === 0, "zero console errors", consoleErrors.length ? consoleErrors.join(" | ") : "0 errors");

    writeFileSync(path.join(OUT, "qa-report.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`\nF3 QA SUMMARY: ${results.filter((r) => r.ok).length} PASS, ${failed} FAIL`);
    return failed === 0 ? 0 : 1;
  } finally {
    if (client) client.close();
    if (launcher) await launcher.stop();
    for (const s of servers) s.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

process.exitCode = await main();
