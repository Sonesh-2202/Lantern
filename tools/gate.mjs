#!/usr/bin/env node
// The validation gate. Run before every phase commit and in CI:
//
//   node tools/gate.mjs [--site <dir>]... [--agentic-web <path>] [--skip-sites] [--skip-chrome]
//
// Steps:
//   1. type check packages/core (tsc --checkJs)
//   2. core tests, desk and hub tests, and tools tests (node:test)
//   3. config/regions.json, registry, shelter and care data, desk privacy, vendored copies, and
//      every file the origin config generates (tools/gen-config.mjs --check)
//   4. browser runtime checks (headless Chrome): hazard_facts across the bridge, the validator page
//   5. leak tests: the node transcript, and the Chrome run with the live desks and a malicious desk
//   6. live sites: every site is served by tools/serve-local.mjs on its fixed port, so the desks
//      answer their APIs. For each: build_network --check, check_partner on its network URL, and the
//      official conformance/check_site. The hub also checks each desk it calls, from the hub's origin.
//   7. the secret scan (tools/check-secrets.mjs) over the working tree and git history
//   8. the model check (tests/hub/otari_smoke.mjs --dry-run): no canary in the model context; no call
//
// Exits 1 if any step fails. Needs Node 22+, Chrome for the browser steps, and the challenge repo
// at ../agentic-web (or --agentic-web). Sites run on the ports in SITE_PORTS, so they stay reachable
// as the registry and the hub's network file name them.

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve, join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const sitesArg = args.flatMap((a, i) => (a === "--site" ? [resolve(args[i + 1])] : []));
const AGENTIC = resolve(opt("--agentic-web") || join(ROOT, "..", "agentic-web"));
const SKILL = join(AGENTIC, "skills", "agentify-website", "scripts");
const results = [];

/** The fixed ports the desks and the hub are served on. They match config/registry.json and the hub's network. */
const LOCAL = JSON.parse(readFileSync(join(ROOT, "config", "environments", "local.json"), "utf8"));
/** The local origin of each site, from config/environments/local.json. */
const LOCAL_ORIGIN = Object.freeze({ "hazard-desk": LOCAL.desks.hazard.origin, "shelter-desk": LOCAL.desks.shelter.origin, "care-desk": LOCAL.desks.care.origin, hub: LOCAL.hub.origin });
const SITE_PORTS = Object.freeze(Object.fromEntries(Object.entries(LOCAL_ORIGIN).map(([name, origin]) => [name, Number(new URL(origin).port)])));

/**
 * Run one command and record its result.
 * @param {string} label
 * @param {string} cmd
 * @param {string[]} cmdArgs
 * @param {{cwd?: string, timeoutMs?: number}} [options]
 */
function run(label, cmd, cmdArgs, { cwd = ROOT, timeoutMs = 15 * 60_000 } = {}) {
  return new Promise((done) => {
    const started = Date.now();
    process.stdout.write(`\n=== ${label}\n`);
    const child = spawn(cmd, cmdArgs, { cwd, stdio: ["ignore", "pipe", "pipe"], shell: false });
    child.stdout.on("data", (c) => process.stdout.write(c));
    child.stderr.on("data", (c) => process.stdout.write(c));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      const ok = code === 0;
      results.push({ label, ok, seconds: Math.round((Date.now() - started) / 1000) });
      done({ ok });
    });
    child.on("error", (e) => { process.stdout.write(String(e)); });
  });
}

/**
 * Start a site on a port, with its API routes, in a child process.
 * @param {string} siteDir
 * @param {number} port
 */
function startSite(siteDir, port) {
  return spawn(process.execPath, [join(ROOT, "tools", "serve-local.mjs"), siteDir, "--port", String(port)], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
}

/**
 * Wait until a URL answers.
 * @param {string} url
 * @param {number} ms
 */
async function waitFor(url, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// 1-3: core, desks, tools, data
const tscBin = join(ROOT, "node_modules", "typescript", "bin", "tsc");
if (existsSync(tscBin)) await run("type check (tsc --checkJs)", process.execPath, [tscBin, "-p", "tsconfig.json"]);
else results.push({ label: "type check (tsc --checkJs): run npm install first", ok: false, seconds: 0 });
const biomeBin = join(ROOT, "node_modules", "@biomejs", "biome", "bin", "biome");
if (existsSync(biomeBin)) await run("lint check (biome lint)", process.execPath, [biomeBin, "lint", "--diagnostic-level=error"]);
else results.push({ label: "lint check (biome lint): run npm install first", ok: false, seconds: 0 });
await run("core tests", process.execPath, ["--test", "packages/core/test/*.test.mjs"]);
await run("desk and hub tests (offline: recorded feeds, desk APIs, the hub's demo model proxy)", process.execPath, ["--test", "sites/*/test/*.test.mjs"]);
await run("tools tests (posters and QR decode, browser validator checks, demo dates)", process.execPath, ["--test", "tools/test/*.test.mjs"]);
await run("config/registry.json and each desk it lists", process.execPath, [join(ROOT, "tools", "validate-registry.mjs")]);
await run("shelter data: schema, core rules, areas, DEMO label", process.execPath, [join(ROOT, "tools", "validate-shelters.mjs")]);
await run("care data: schema, core rules, areas, DEMO label", process.execPath, [join(ROOT, "tools", "validate-care.mjs")]);
await run("zero inbound sly_data for every desk (tools/check-desk-privacy.mjs)", process.execPath, [join(ROOT, "tools", "check-desk-privacy.mjs")]);
await run("vendored copies match their source (tools/vendor.mjs --check)", process.execPath, [join(ROOT, "tools", "vendor.mjs"), "--check", "--agentic-web", AGENTIC]);
await run("frontend bundle freshness (sites/hub/app/ >= frontend/src, vite.config.js, package.json)", process.execPath, ["--input-type=module", "-e",
  "import { existsSync, statSync } from 'node:fs'; import { newestMtime } from './tools/lib/env-loader.mjs';" +
  "const js = 'sites/hub/app/hub.js'; const css = 'sites/hub/app/hub.css';" +
  "if (!existsSync(js) || !existsSync(css)) { console.error('Missing built bundle in sites/hub/app/. Run: npm run build:frontend'); process.exit(1); }" +
  "const built = Math.min(statSync(js).mtimeMs, statSync(css).mtimeMs);" +
  "const src = Math.max(newestMtime('frontend/src'), statSync('frontend/vite.config.js').mtimeMs, statSync('frontend/package.json').mtimeMs);" +
  "if (src > built) { console.error('sites/hub/app/ bundle is older than frontend sources/config. Run: npm run build:frontend'); process.exit(1); }" +
  "console.log('OK: sites/hub/app/ bundle is up to date');"]);
await run("config: every generated file matches config/environments/local.json (tools/gen-config.mjs --env local --check)", process.execPath, [join(ROOT, "tools", "gen-config.mjs"), "--env", "local", "--check"]);
await run("config/regions.json", process.execPath, ["--input-type=module", "-e",
  "import { validateRegions } from './packages/core/src/index.js'; import { readFileSync } from 'node:fs';" +
  "const p = validateRegions(JSON.parse(readFileSync('config/regions.json', 'utf8')));" +
  "if (p.length) { console.error(p.join('\\n')); process.exit(1); } console.log('OK: config/regions.json is valid');"]);

// 4-5: browser and leak checks (before the live sites start, so the ports are free)
await run("runtime: hazard_facts across the bridge, headless Chrome (tests/runtime)", process.execPath, [join(ROOT, "tests", "runtime", "hazard_facts_check.mjs"), "--agentic-web", AGENTIC]);
await run("browser checks: validator page and demo poster, headless Chrome (tests/browser)", process.execPath, [join(ROOT, "tests", "browser", "validator_and_poster_check.mjs"), "--agentic-web", AGENTIC]);
await run("leak test: the hub's four channels and a malicious desk (node transcript)", process.execPath, [join(ROOT, "tests", "leak", "leak_test.mjs")]);
if (!args.includes("--skip-chrome")) {
  await run("leak test in Chrome: the hub page, the real runtime, live desks and a malicious shelter desk (tests/leak/chrome_leak_test.mjs)", process.execPath, [join(ROOT, "tests", "leak", "chrome_leak_test.mjs"), "--agentic-web", AGENTIC]);
  await run("one-click drill in Chrome: ?drill=flood&start=1 starts by itself, one card per desk (tests/hub/drill_start_check.mjs)", process.execPath, [join(ROOT, "tests", "hub", "drill_start_check.mjs"), "--agentic-web", AGENTIC]);
  await run("one-click drill in Chrome: ?drill=cyclone&start=1 (tests/hub/drill_start_check.mjs --cyclone)", process.execPath, [join(ROOT, "tests", "hub", "drill_start_check.mjs"), "--agentic-web", AGENTIC, "--cyclone"]);
}

// 6: live sites
if (!args.includes("--skip-sites")) {
  const dirs = sitesArg.length ? sitesArg : existsSync(join(ROOT, "sites"))
    ? readdirSync(join(ROOT, "sites"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(ROOT, "sites", d.name)).filter((d) => existsSync(join(d, "agent-manifest.json")))
    : [];
  if (!dirs.length) console.log("\n=== sites: none with an agent-manifest.json yet");
  if (dirs.length && !existsSync(SKILL)) {
    results.push({ label: `agentic-web repo not found at ${AGENTIC}`, ok: false, seconds: 0 });
  } else {
    const servers = [];
    const live = [];
    let spare = 8800;
    try {
      // Start every site first: the hub's check needs the desks answering.
      for (const dir of dirs) {
        const name = basename(dir);
        const port = SITE_PORTS[name] ?? spare++;
        const manifest = JSON.parse(readFileSync(join(dir, "agent-manifest.json"), "utf8"));
        const network = manifest.networks?.[0]?.name;
        if (!network || !existsSync(join(dir, `${network}.hocon`))) {
          results.push({ label: `${name}: no ${network}.hocon next to the manifest`, ok: false, seconds: 0 });
          continue;
        }
        servers.push(startSite(dir, port));
        live.push({ name, dir, port, network, base: `http://127.0.0.1:${port}` });
      }
      for (const site of live) {
        if (!(await waitFor(`${site.base}/agent-manifest.json`))) results.push({ label: `${site.name}: server did not start on port ${site.port}`, ok: false, seconds: 0 });
      }
      for (const site of live) {
        if (!results.some((r) => r.label === `${site.name}: server did not start on port ${site.port}`)) {
          await run(`${site.name}: build_network --check`, process.execPath, [join(SKILL, "build_network.mjs"), join(site.dir, `${site.network}.hocon`), "--manifest", join(site.dir, "agent-manifest.json"), "--check"]);
          await run(`${site.name}: check_partner on its network (${site.base}/${site.network})`, process.execPath, [join(SKILL, "check_partner.mjs"), `${site.base}/${site.network}`]);
          if (site.name === "hub") {
            // The desks as the hub sees them: from the hub's origin, on the live desks.
            for (const desk of live.filter((s) => ["hazard-desk", "shelter-desk", "care-desk"].includes(s.name))) {
              await run(`hub calls ${desk.name}: check_partner from the hub's origin`, process.execPath, [join(SKILL, "check_partner.mjs"), `${LOCAL_ORIGIN[desk.name]}/${desk.network}`, "--origin", LOCAL_ORIGIN.hub]);
            }
          }
          await run(`${site.name}: conformance/check_site (official)`, process.execPath, [join(AGENTIC, "conformance", "check_site.mjs"), `${site.base}/`, "--local-site", "--scripted-only"], { cwd: AGENTIC });
        }
      }
    } finally {
      for (const s of servers) s.kill();
    }
  }
}

// 7-8: secrets and the model context
await run("secret scan: working tree and git history (tools/check-secrets.mjs)", process.execPath, [join(ROOT, "tools", "check-secrets.mjs")]);
await run("model context check: no canary in what the hub's model would receive, no call (tests/hub/otari_smoke.mjs --dry-run)", process.execPath, [join(ROOT, "tests", "hub", "otari_smoke.mjs"), "--dry-run"]);

console.log("\n=== Gate summary");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.seconds ? ` (${r.seconds}s)` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\nGATE FAILED: ${failed} step(s)` : "\nGATE PASSED");
process.exit(failed ? 1 : 0);
