#!/usr/bin/env node
// The validation gate. Run before every phase commit and in CI:
//
//   node tools/gate.mjs [--site <dir>]... [--agentic-web <path>] [--skip-sites]
//
// Steps:
//   1. type check packages/core (tsc --checkJs)
//   2. core tests (node:test)
//   3. config/regions.json validation
//   4. for every site (sites/* with an agent-manifest.json, or each --site):
//      a. build_network.mjs --check
//      b. serve it with serve_site.mjs on 127.0.0.1
//      c. check_partner.mjs on its network URL, as any other site sees it
//      d. the official conformance/check_site.mjs --local-site --scripted-only
//
// Exits 1 if any step fails. Needs Node 22+, Chrome for check_site, and the challenge
// repo at ../agentic-web (or --agentic-web).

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

function run(label, cmd, cmdArgs, { cwd = ROOT, timeoutMs = 15 * 60_000 } = {}) {
  return new Promise((done) => {
    const started = Date.now();
    process.stdout.write(`\n=== ${label}\n`);
    const child = spawn(cmd, cmdArgs, { cwd, stdio: ["ignore", "pipe", "pipe"], shell: false });
    let tail = "";
    const keep = (chunk) => { const s = chunk.toString(); process.stdout.write(s); tail = (tail + s).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      const ok = code === 0;
      results.push({ label, ok, seconds: Math.round((Date.now() - started) / 1000) });
      done({ ok, tail });
    });
    child.on("error", (e) => { keep(String(e)); });
  });
}

function startServer(siteDir, port) {
  const child = spawn(process.execPath, [join(SKILL, "serve_site.mjs"), siteDir, "--port", String(port)], { cwd: AGENTIC, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", () => {});
  child.stderr.on("data", (d) => process.stderr.write(`[serve ${basename(siteDir)}] ${d}`));
  return child;
}

async function waitFor(url, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// 1-3: core
const tscBin = join(ROOT, "node_modules", "typescript", "bin", "tsc");
if (existsSync(tscBin)) await run("type check (tsc --checkJs)", process.execPath, [tscBin, "-p", "tsconfig.json"]);
else results.push({ label: "type check (tsc --checkJs): run npm install first", ok: false, seconds: 0 });
await run("core tests", process.execPath, ["--test", "packages/core/test/*.test.mjs"]);
await run("desk tests (offline: hazard feed, shelter and care desks, recorded feeds)", process.execPath, ["--test", "sites/*/test/*.test.mjs"]);
await run("tools tests (posters and QR decode, browser validator checks, demo dates)", process.execPath, ["--test", "tools/test/*.test.mjs"]);
await run("config/registry.json and each desk it lists", process.execPath, [join(ROOT, "tools", "validate-registry.mjs")]);
await run("shelter data: schema, core rules, areas, DEMO label", process.execPath, [join(ROOT, "tools", "validate-shelters.mjs")]);
await run("care data: schema, core rules, areas, DEMO label", process.execPath, [join(ROOT, "tools", "validate-care.mjs")]);
await run("zero inbound sly_data for every desk (tools/check-desk-privacy.mjs)", process.execPath, [join(ROOT, "tools", "check-desk-privacy.mjs")]);
await run("vendored copies match their source (tools/vendor.mjs --check)", process.execPath, [join(ROOT, "tools", "vendor.mjs"), "--check", "--agentic-web", AGENTIC]);
await run("runtime: hazard_facts across the bridge, headless Chrome (tests/runtime)", process.execPath, [join(ROOT, "tests", "runtime", "hazard_facts_check.mjs"), "--agentic-web", AGENTIC]);
await run("config/regions.json", process.execPath, ["--input-type=module", "-e",
  "import { validateRegions } from './packages/core/src/index.js'; import { readFileSync } from 'node:fs';" +
  "const p = validateRegions(JSON.parse(readFileSync('config/regions.json', 'utf8')));" +
  "if (p.length) { console.error(p.join('\\n')); process.exit(1); } console.log('OK: config/regions.json is valid');"]);

// 4: sites
if (!args.includes("--skip-sites")) {
  const siteDirs = sitesArg.length ? sitesArg : existsSync(join(ROOT, "sites"))
    ? readdirSync(join(ROOT, "sites"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(ROOT, "sites", d.name)).filter((d) => existsSync(join(d, "agent-manifest.json")))
    : [];
  if (!siteDirs.length) console.log("\n=== sites: none with an agent-manifest.json yet");
  if (siteDirs.length && !existsSync(SKILL)) {
    results.push({ label: `agentic-web repo not found at ${AGENTIC}`, ok: false, seconds: 0 });
  } else {
    let port = 8790;
    for (const dir of siteDirs) {
      const name = basename(dir);
      const manifest = JSON.parse(readFileSync(join(dir, "agent-manifest.json"), "utf8"));
      const network = manifest.networks?.[0]?.name;
      const hocon = join(dir, `${network}.hocon`);
      if (!network || !existsSync(hocon)) { results.push({ label: `${name}: no ${network}.hocon next to the manifest`, ok: false, seconds: 0 }); continue; }
      await run(`${name}: build_network --check`, process.execPath, [join(SKILL, "build_network.mjs"), hocon, "--manifest", join(dir, "agent-manifest.json"), "--check"]);
      const p = port++;
      const server = startServer(dir, p);
      try {
        const base = `http://127.0.0.1:${p}`;
        if (!(await waitFor(`${base}/agent-manifest.json`))) { results.push({ label: `${name}: server did not start`, ok: false, seconds: 0 }); continue; }
        await run(`${name}: check_partner`, process.execPath, [join(SKILL, "check_partner.mjs"), `${base}/${network}`]);
        await run(`${name}: conformance/check_site (official)`, process.execPath, [join(AGENTIC, "conformance", "check_site.mjs"), `${base}/`, "--local-site", "--scripted-only"], { cwd: AGENTIC });
      } finally {
        server.kill();
      }
    }
  }
}

console.log("\n=== Gate summary");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.seconds ? ` (${r.seconds}s)` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\nGATE FAILED: ${failed} step(s)` : "\nGATE PASSED");
process.exit(failed ? 1 : 0);
