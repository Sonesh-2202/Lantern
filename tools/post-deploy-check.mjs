#!/usr/bin/env node
// tools/post-deploy-check.mjs: checks the live Lantern sites after they are deployed.
//
//   node tools/post-deploy-check.mjs                   the production origins in config/environments/production.json
//   node tools/post-deploy-check.mjs --env local       the local servers (npm run serve, four terminals)
//   options:
//     --agentic-web <path>   the challenge repository, for check_site and check_partner (default ../agentic-web)
//     --skip-official        skip check_site and check_partner (the HTTP checks still run)
//     --timeout <ms>         per request (default 45000; the desks may read live feeds)
//
// For each site it checks the manifest, the network file, the CORS header, and that no local address
// is left. The desks must answer a real cell and pass the core readers (the same readers the hub uses).
// The hub must report its model state, serve its page, and serve both drill links. Then it runs the
// official check_site on each origin, and check_partner for each desk as the hub calls it.
// Exits 1 when any check fails. Read-only: it sends no household data and makes no writes.

import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadEnvironment, DESK_KEYS, ROOT } from "./gen-config.mjs";
import { readHazardFacts, readShelterFacts, readCareFacts, geohashEncode } from "../packages/core/src/index.js";

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };
const envName = opt("--env", "production");
const agenticWeb = path.resolve(opt("--agentic-web", path.join(ROOT, "..", "agentic-web")));
const skipOfficial = args.includes("--skip-official");
const timeoutMs = Number(opt("--timeout", "45000"));

/** Cell for Houston, where the curated demo shelter and care records are. */
const CELL = geohashEncode(29.7604, -95.3698, 5);
const HUB_STATES = ["live", "disabled", "expired", "budget_refused", "unavailable"];
const LOCAL_ADDRESS = /localhost|127\.0\.0\.1|\[::1\]/;
const VISITOR = "https://visitor.example.test";

/** @type {{label: string, ok: boolean, detail: string}[]} */
const results = [];

/**
 * Record one check. A thrown error is a failed check, with its message.
 * @param {string} label
 * @param {() => Promise<string | void> | string | void} fn
 */
async function check(label, fn) {
  try {
    const detail = await fn();
    results.push({ label, ok: true, detail: detail || "" });
  } catch (error) {
    results.push({ label, ok: false, detail: /** @type {Error} */ (error).message });
  }
}

/**
 * GET a URL with a timeout. Returns the status, headers and body text.
 * @param {string} url
 * @param {Record<string, string>} [headers]
 */
async function get(url, headers = {}) {
  const response = await fetch(url, { headers: { accept: "*/*", ...headers }, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

/** @param {{status: number, text: string}} r  @param {string} url */
function parseJson(r, url) {
  if (r.status !== 200) throw new Error(`${url} answered ${r.status}`);
  try { return JSON.parse(r.text); } catch { throw new Error(`${url} did not return JSON`); }
}

/**
 * Run the official tools from the challenge repository, and report their exit code.
 * @param {string[]} cmdArgs
 * @param {string} cwd
 */
function official(cmdArgs, cwd) {
  return new Promise((done) => {
    const child = spawn(process.execPath, cmdArgs, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { out += c; });
    child.on("close", (code) => done({ code, out }));
    child.on("error", (e) => done({ code: 1, out: String(e) }));
  });
}

async function main() {
  const envPath = path.join(ROOT, "config", "environments", `${envName}.json`);
  const env = loadEnvironment(readFileSync(envPath, "utf8"), envName);
  const hub = env.hub.origin;
  const sites = [
    { name: "hub", origin: hub, network: "lantern_hub", peers: DESK_KEYS.map((k) => env.desks[k].origin) },
    ...DESK_KEYS.map((k) => ({ name: `${k} desk`, key: k, origin: env.desks[k].origin, network: env.desks[k].network, peers: [] })),
  ];
  console.log(`post-deploy check: ${envName}`);
  for (const s of sites) console.log(`  ${s.name.padEnd(14)} ${s.origin}`);

  for (const site of sites) {
    const o = site.origin;
    await check(`${site.name}: manifest answers and names network "${site.network}"`, async () => {
      const url = `${o}/agent-manifest.json`;
      const manifest = parseJson(await get(url), url);
      if (manifest.networks?.[0]?.name !== site.network) throw new Error(`networks[0].name is "${manifest.networks?.[0]?.name}", not "${site.network}"`);
      return `${manifest.networks.length} network`;
    });
    await check(`${site.name}: allowed_peers match the config`, async () => {
      const manifest = parseJson(await get(`${o}/agent-manifest.json`), `${o}/agent-manifest.json`);
      const got = [...(manifest.allowed_peers || [])].sort();
      const want = [...site.peers].sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`allowed_peers is ${JSON.stringify(got)}, the config says ${JSON.stringify(want)}`);
      return got.length ? `${got.length} peers` : "no peers (a desk calls nothing)";
    });
    await check(`${site.name}: network file loads and lists its tools`, async () => {
      const url = `${o}/${site.network}.network.json`;
      const r = await get(url);
      const network = parseJson(r, url);
      if (!Array.isArray(network.tools) || network.tools.length === 0) throw new Error("the network file lists no tools");
      if (site.key === undefined && network.tools[0]?.name !== "lantern_coordinator") {
        throw new Error(`the hub's first tool is "${network.tools[0]?.name}", not lantern_coordinator`);
      }
      if (site.key === undefined) {
        for (const k of DESK_KEYS) {
          const want = `${env.desks[k].origin}/${env.desks[k].network}`;
          if (!r.text.includes(want)) throw new Error(`the network does not name ${want}`);
        }
      }
      return "ok";
    });
    await check(`${site.name}: CORS header on the public manifest is "${env.cors.publicRead}"`, async () => {
      const r = await get(`${o}/agent-manifest.json`, { origin: VISITOR });
      const acao = r.headers.get("access-control-allow-origin");
      if (acao !== env.cors.publicRead) throw new Error(`Access-Control-Allow-Origin is ${acao === null ? "missing" : acao}`);
      return acao;
    });
    if (envName === "production") {
      await check(`${site.name}: no local address in the manifest or the network file`, async () => {
        const manifestText = (await get(`${o}/agent-manifest.json`)).text;
        const networkText = (await get(`${o}/${site.network}.network.json`)).text;
        if (LOCAL_ADDRESS.test(manifestText) || LOCAL_ADDRESS.test(networkText)) throw new Error("a local address is still in a published file");
      });
    }
  }

  // Desk reads, as the hub makes them: the same readers, and the CORS header a browser needs.
  const deskReads = [
    ["hazard", `${env.desks.hazard.origin}/api/alerts?cell=${CELL}`, (b) => readHazardFacts(b, { register: [], allowDrill: false })],
    ["shelter", `${env.desks.shelter.origin}/api/shelters?op=find&cell=${CELL}&partySize=2`, (b) => readShelterFacts(b)],
    ["care", `${env.desks.care.origin}/api/care?op=find&cell=${CELL}&kinds=hospital`, (b) => readCareFacts(b)],
  ];
  for (const [key, url, read] of deskReads) {
    await check(`${key} desk: a real read answers and passes the core reader`, async () => {
      const r = await get(url, { origin: hub });
      const body = parseJson(r, url);
      const got = read(body);
      if (!got.ok) throw new Error(`the reader refused the answer: ${got.problems[0]}`);
      const acao = r.headers.get("access-control-allow-origin");
      if (acao !== env.cors.publicRead) throw new Error(`the read has Access-Control-Allow-Origin ${acao ?? "missing"}`);
      return `${got.facts?.coverage?.status ?? got.facts?.alerts?.length ?? "ok"}`;
    });
  }

  await check("hub: the demo model status is a known state, with CORS and no key", async () => {
    const url = `${hub}/api/llm/status`;
    const r = await get(url, { origin: VISITOR });
    const body = parseJson(r, url);
    if (!HUB_STATES.includes(body.state)) throw new Error(`state "${body.state}" is not one the page knows`);
    if (r.headers.get("access-control-allow-origin") !== "*") throw new Error("the status has no Access-Control-Allow-Origin: *");
    if (/OTARI_API_KEY|otk_v1_|sk-|Bearer /i.test(r.text)) throw new Error("the status text looks like it holds a key");
    return body.state;
  });
  await check("hub: the chat route answers through the rewrite (GET is refused with 405)", async () => {
    const r = await get(`${hub}/api/llm/chat/completions`);
    if (r.status !== 405) throw new Error(`answered ${r.status}, expected 405`);
  });
  await check("hub: the page loads and mounts the React app", async () => {
    const r = await get(`${hub}/`);
    if (r.status !== 200) throw new Error(`answered ${r.status}`);
    if (!r.text.includes('id="lantern-root"') && !r.text.includes('id="hub-status"')) {
      throw new Error("the page has no #lantern-root mount or #hub-status");
    }
  });
  for (const scenario of ["flood", "cyclone"]) {
    await check(`hub: drill link ?drill=${scenario}&start=1 loads the page`, async () => {
      const r = await get(`${hub}/?drill=${scenario}&start=1`);
      if (r.status !== 200 || (!r.text.includes('id="lantern-root"') && !r.text.includes('id="hub-status"'))) {
        throw new Error(`answered ${r.status}`);
      }
    });
  }

  if (!skipOfficial) {
    for (const site of sites) {
      await check(`${site.name}: official check_site (scripted, live origin)`, async () => {
        // A local run is a build on this computer, so the official check needs --local-site. A
        // production run has no such flag: the check then requires a public address, as visitors need.
        const localFlag = envName === "local" ? ["--local-site"] : [];
        const r = await official([path.join(agenticWeb, "conformance", "check_site.mjs"), `${site.origin}/`, "--scripted-only", "--timeout", String(timeoutMs), ...localFlag], agenticWeb);
        if (r.code !== 0) throw new Error(`exit ${r.code}: ${r.out.trim().split("\n").slice(-3).join(" | ")}`);
        return "PASS";
      });
    }
    for (const k of DESK_KEYS) {
      const desk = env.desks[k];
      await check(`hub calls ${k} desk: official check_partner from the hub's origin`, async () => {
        const script = path.join(agenticWeb, "skills", "agentify-website", "scripts", "check_partner.mjs");
        const r = await official([script, `${desk.origin}/${desk.network}`, "--origin", hub], agenticWeb);
        if (r.code !== 0) throw new Error(`exit ${r.code}: ${r.out.trim().split("\n").slice(-3).join(" | ")}`);
        return "PASS";
      });
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log("\nchecks:");
  for (const r of results) console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? `  (${r.detail})` : ""}${r.ok ? "" : `\n        ${r.detail}`}`);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

export { main };
