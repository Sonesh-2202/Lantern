#!/usr/bin/env node
// tools/gen-config.mjs: writes every desk and hub origin, and the values that depend on them, from
// config/environments/<env>.json. The origins are typed only in that file.
//
//   node tools/gen-config.mjs --env local           write the local values (the committed files)
//   node tools/gen-config.mjs --env production      write the production values (the Vercel build does this)
//   node tools/gen-config.mjs --env local --check   write nothing; exit 1 when a file differs from the config
//
// Written, per environment:
//   sites/hub/agent-manifest.json        llm_router.base_url and allowed_peers
//   sites/hub/lantern_hub.hocon          the partner URLs the hub calls
//   sites/hub/lantern_hub.network.json   the same URLs in the built network
//   sites/hub/hub-config.json            the desks the page calls
//   config/registry.json                 each desk's origin
//   sites/<site>/vercel.json             CORS for public JSON files, the build step, and the rewrites
//
// The production build (see docs/DEPLOY.md) runs this with LANTERN_ENV=production. It does not need
// the agentic-web repository: the network file is rewritten here, and --check runs build_network.mjs
// only on a machine that has agentic-web next to this repository.

import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DESK_KEYS = Object.freeze(["hazard", "shelter", "care"]);
/** The hub's network name, as lantern_hub.hocon and the hub's manifest name it. */
export const HUB_NETWORK = "lantern_hub";
/** Each site's folder, relative to the repository root. */
export const SITES = Object.freeze({ hub: "sites/hub", hazard: "sites/hazard-desk", shelter: "sites/shelter-desk", care: "sites/care-desk" });
/** The desk's id in config/registry.json. */
const REGISTRY_IDS = Object.freeze({ hazard: "hazard-desk", shelter: "shelter-desk", care: "care-desk" });
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/;

/**
 * Problems with one origin. Production origins must be https and must not be a local address.
 * @param {string} name  A label for the message, such as "desks.hazard.origin".
 * @param {unknown} value
 * @param {{strict: boolean}} options  strict: the production rules.
 * @returns {string[]}
 */
export function originProblems(name, value, { strict }) {
  if (typeof value !== "string" || value.trim() === "") {
    return [strict ? `${name} is empty. Set it to the https address of the Vercel project (docs/DEPLOY.md, step 3).` : `${name} is empty.`];
  }
  let url;
  try { url = new URL(value); } catch { return [`${name} is not a URL: ${value}`]; }
  const problems = [];
  if (url.pathname !== "/" || url.search || url.hash || value.endsWith("/")) {
    problems.push(`${name} must be the origin only: no path, query or trailing slash.`);
  }
  if (strict && url.protocol !== "https:") problems.push(`${name} must start with https:// in production.`);
  if (strict && LOCAL_HOST.test(url.hostname)) problems.push(`${name} is a local address, which production cannot use.`);
  if (!strict && url.protocol !== "http:" && url.protocol !== "https:") problems.push(`${name} must be http or https.`);
  return problems;
}

/**
 * Check one environment file. Returns every problem, not just the first.
 * @param {any} env
 * @param {{strict: boolean}} options
 * @returns {string[]}
 */
export function environmentProblems(env, { strict }) {
  if (!env || typeof env !== "object") return ["The environment file is not an object."];
  const problems = [];
  if (!env.hub || typeof env.hub !== "object") problems.push("hub is missing.");
  else problems.push(...originProblems("hub.origin", env.hub.origin, { strict }));
  for (const key of DESK_KEYS) {
    const desk = env.desks?.[key];
    if (!desk) { problems.push(`desks.${key} is missing.`); continue; }
    problems.push(...originProblems(`desks.${key}.origin`, desk.origin, { strict }));
    if (typeof desk.network !== "string" || !/^[a-z_]+$/.test(desk.network)) problems.push(`desks.${key}.network must be the network name, such as ${key === "hazard" ? "hazard_desk" : `${key}_desk`}.`);
    if (typeof desk.label !== "string" || desk.label.trim() === "") problems.push(`desks.${key}.label is empty.`);
  }
  if (typeof env.cors?.publicRead !== "string" || env.cors.publicRead.trim() === "") problems.push("cors.publicRead is empty.");
  // Every origin must be different, so a desk cannot be mistaken for the hub or for another desk.
  const origins = [env.hub?.origin, ...DESK_KEYS.map((k) => env.desks?.[k]?.origin)].filter((o) => typeof o === "string" && o !== "");
  if (new Set(origins).size !== origins.length) problems.push("Two sites have the same origin. The hub and each desk need their own.");
  return problems;
}

/**
 * Load one environment file, or throw with every problem in it.
 * @param {string} text  The JSON text of config/environments/<env>.json.
 * @param {string} name  The environment's name, which must match the file's "environment".
 * @returns {any}
 */
export function loadEnvironment(text, name) {
  const env = JSON.parse(text);
  if (env.environment !== name) throw new Error(`The file says environment "${env.environment}", not "${name}".`);
  const problems = environmentProblems(env, { strict: name === "production" });
  if (problems.length) throw new Error(`config/environments/${name}.json:\n  - ${problems.join("\n  - ")}`);
  return env;
}

/** @param {unknown} value */
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Replace every partner URL for one desk's network with the environment's origin.
 * @param {string} text
 * @param {{origin: string, network: string}} desk
 * @returns {{text: string, count: number}}
 */
function replaceDeskUrls(text, desk) {
  let count = 0;
  const pattern = new RegExp(`"https?://[^"\\s]+/${desk.network}"`, "g");
  const out = text.replace(pattern, () => { count += 1; return `"${desk.origin}/${desk.network}"`; });
  return { text: out, count };
}

/**
 * The vercel.json for one site. The CORS value comes from the environment; the API functions set
 * their own CORS headers in code, so this file adds the header only to public JSON files.
 * @param {string} site  hub, hazard, shelter or care.
 * @param {any} env
 */
export function vercelConfig(site, env) {
  const network = site === "hub" ? HUB_NETWORK : env.desks[site].network;
  // The public JSON a browser on another site reads (the hub reads the desks' manifests and network
  // files). Listed one by one: a catch-all rule would also match the API routes, which set their own
  // Access-Control-Allow-Origin in code, and a duplicate header is refused by browsers.
  const publicFiles = [
    "/agent-manifest.json", "/links.json", "/agent-mcp.json", `/${network}.network.json`, "/bridge/agent-manifest.json",
  ];
  const config = {
    $schema: "https://openapi.vercel.sh/vercel.json",
    // Runs in this site's folder (sites/<name>) on Vercel. It needs LANTERN_ENV, and the source files
    // outside the root directory (see docs/DEPLOY.md, step 1 item 4). The ${VAR:?} form stops the build if it is unset.
    buildCommand: "node ../../tools/gen-config.mjs --env \"${LANTERN_ENV:?set LANTERN_ENV to production}\"",
    outputDirectory: ".",
    headers: [
      { source: "/.well-known/:file", headers: [{ key: "Access-Control-Allow-Origin", value: env.cors.publicRead }] },
      ...publicFiles.map((source) => ({ source, headers: [{ key: "Access-Control-Allow-Origin", value: env.cors.publicRead }] })),
      { source: "/runtime/sandbox-worker.js", headers: [
        { key: "Content-Security-Policy", value: "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'" },
      ] },
      { source: "/", headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      ] },
      { source: "/index.html", headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      ] },
      { source: "/:path*", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ] },
    ],
  };
  if (site === "hub") {
    // The demo model proxy has sub-paths (/api/llm/status, /api/llm/chat/completions). The function
    // reads its route from the "route" query value.
    config.rewrites = [{ source: "/api/llm/:path*", destination: "/api/llm?route=:path*" }];
  }
  return config;
}

/**
 * Every generated text, computed from the environment and the committed sources. Pure: the caller
 * supplies the reader, so tests can use fake files.
 * @param {any} env
 * @param {(relPath: string) => Promise<string> | string} read
 * @returns {Promise<Map<string, {kind: "json" | "text", value: any}>>}
 */
export async function generatedFiles(env, read) {
  /** @type {Map<string, {kind: "json" | "text", value: any}>} */
  const out = new Map();

  const manifest = JSON.parse(await read(`${SITES.hub}/agent-manifest.json`));
  manifest.llm_router = { ...manifest.llm_router, base_url: `${env.hub.origin}/api/llm` };
  manifest.allowed_peers = DESK_KEYS.map((k) => env.desks[k].origin);
  out.set(`${SITES.hub}/agent-manifest.json`, { kind: "json", value: manifest });

  let hocon = await read(`${SITES.hub}/lantern_hub.hocon`);
  let network = await read(`${SITES.hub}/lantern_hub.network.json`);
  for (const key of DESK_KEYS) {
    const desk = env.desks[key];
    const inHocon = replaceDeskUrls(hocon, desk);
    if (inHocon.count === 0) throw new Error(`lantern_hub.hocon names no partner URL for ${desk.network}; the hub would lose the ${key} desk.`);
    hocon = inHocon.text;
    network = replaceDeskUrls(network, desk).text;
  }
  out.set(`${SITES.hub}/lantern_hub.hocon`, { kind: "text", value: hocon });
  out.set(`${SITES.hub}/lantern_hub.network.json`, { kind: "text", value: network });

  const hubConfig = JSON.parse(await read(`${SITES.hub}/hub-config.json`));
  hubConfig.desks = Object.fromEntries(DESK_KEYS.map((k) => {
    const desk = env.desks[k];
    return [k, { origin: desk.origin, label: desk.label, link: `${desk.origin}/${desk.network}` }];
  }));
  out.set(`${SITES.hub}/hub-config.json`, { kind: "json", value: hubConfig });

  const registry = JSON.parse(await read("config/registry.json"));
  for (const desk of registry.desks) {
    const key = DESK_KEYS.find((k) => REGISTRY_IDS[k] === desk.id);
    if (!key) throw new Error(`config/registry.json has a desk "${desk.id}" that no environment names.`);
    desk.origin = env.desks[key].origin;
  }
  out.set("config/registry.json", { kind: "json", value: registry });

  for (const site of Object.keys(SITES)) {
    out.set(`${SITES[site]}/vercel.json`, { kind: "json", value: vercelConfig(site, env) });
  }
  return out;
}

/**
 * Whether the text on disk already says what the generated value says.
 * @param {{kind: "json" | "text", value: any}} wanted
 * @param {string | null} onDisk
 */
function sameContent(wanted, onDisk) {
  if (onDisk === null) return false;
  if (wanted.kind === "text") return onDisk === wanted.value;
  try { return JSON.stringify(JSON.parse(onDisk)) === JSON.stringify(wanted.value); } catch { return false; }
}

/** @param {{kind: "json" | "text", value: any}} wanted */
const contentText = (wanted) => (wanted.kind === "text" ? wanted.value : jsonText(wanted.value));

/**
 * Run build_network.mjs --check for the hub, when agentic-web is next to this repository.
 * @returns {Promise<{ran: boolean, problem: string | null}>}
 */
async function checkHubNetwork() {
  const builder = path.resolve(ROOT, "..", "agentic-web", "skills", "agentify-website", "scripts", "build_network.mjs");
  if (!existsSync(builder)) return { ran: false, problem: null };
  const args = [builder, `${SITES.hub}/lantern_hub.hocon`, "--manifest", `${SITES.hub}/agent-manifest.json`, "--runtime", `${SITES.hub}/runtime`, "--check"];
  try {
    await execFileP(process.execPath, args, { cwd: ROOT });
    return { ran: true, problem: null };
  } catch (error) {
    return { ran: true, problem: `build_network.mjs --check failed: ${/** @type {any} */ (error).stdout || /** @type {Error} */ (error).message}` };
  }
}

/**
 * The command line.
 * @param {string[]} argv
 */
export async function main(argv) {
  const args = new Set(argv);
  const envIndex = argv.indexOf("--env");
  const name = envIndex >= 0 ? argv[envIndex + 1] : process.env.LANTERN_ENV || "local";
  if (!["local", "production"].includes(name)) throw new Error(`--env must be local or production, not "${name}".`);
  const checkOnly = args.has("--check");
  const envPath = path.join(ROOT, "config", "environments", `${name}.json`);
  const env = loadEnvironment(await readFile(envPath, "utf8"), name);

  const read = (/** @type {string} */ rel) => readFile(path.join(ROOT, rel), "utf8");
  const files = await generatedFiles(env, read);
  if (args.has("--validate")) {
    // Computes every output from the sources and writes nothing. Use it to test production values.
    console.log(`config (${name}): valid. ${files.size} generated files can be written from it.`);
    return;
  }

  /** @type {string[]} */
  const differs = [];
  for (const [rel, wanted] of files) {
    const onDisk = existsSync(path.join(ROOT, rel)) ? await read(rel) : null;
    if (sameContent(wanted, onDisk)) continue;
    if (checkOnly) { differs.push(rel); continue; }
    await writeFile(path.join(ROOT, rel), contentText(wanted));
    console.log(`wrote ${rel}`);
  }

  if (checkOnly) {
    if (differs.length) {
      console.error(`These files differ from config/environments/${name}.json. Run: npm run config:gen -- --env ${name}`);
      for (const rel of differs) console.error(`  - ${rel}`);
      process.exitCode = 1;
      return;
    }
    const network = await checkHubNetwork();
    if (network.problem) {
      console.error(network.problem);
      process.exitCode = 1;
      return;
    }
    console.log(`config (${name}): every generated file matches config/environments/${name}.json${network.ran ? "; build_network --check passed" : "; build_network skipped (no agentic-web folder beside this repository)"}`);
  } else {
    console.log(`config (${name}): written`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
