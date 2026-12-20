// The config generator: one environment file sets every desk and hub origin. These tests check that
// the production values contain no local address, that an unset production origin stops the
// generator, that the committed local files are what the generator writes, and that vercel.json
// carries the CORS value from the config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  originProblems, environmentProblems, loadEnvironment, generatedFiles, vercelConfig, SITES,
} from "../gen-config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const readRepo = (/** @type {string} */ rel) => readFileSync(path.join(ROOT, rel), "utf8");
const localEnv = JSON.parse(readRepo("config/environments/local.json"));
const PRODUCTION = {
  environment: "production",
  hub: { origin: "https://lantern-hub.example.test", label: "Lantern Hub" },
  desks: {
    hazard: { origin: "https://lantern-hazard.example.test", network: "hazard_desk", label: "Lantern Hazard Desk" },
    shelter: { origin: "https://lantern-shelter.example.test", network: "shelter_desk", label: "Lantern Shelter Desk" },
    care: { origin: "https://lantern-care.example.test", network: "care_desk", label: "Lantern Care Desk" },
  },
  cors: { publicRead: "*" },
};

test("config: production origins must be https, origin-only, and not local", () => {
  assert.deepEqual(originProblems("x", "https://lantern.example.test", { strict: true }), []);
  assert.match(originProblems("x", "", { strict: true })[0], /is empty/);
  assert.match(originProblems("x", "http://lantern.example.test", { strict: true })[0], /https/);
  assert.match(originProblems("x", "https://localhost:8794", { strict: true })[0], /local address/);
  assert.match(originProblems("x", "https://lantern.example.test/", { strict: true })[0], /origin only/);
  assert.match(originProblems("x", "https://lantern.example.test/hub", { strict: true })[0], /origin only/);
  assert.match(originProblems("x", "not a url", { strict: false })[0], /not a URL/);
  assert.deepEqual(originProblems("x", "http://localhost:8790", { strict: false }), [], "local values are allowed in the local file");
});

test("config: the production file refuses an empty origin, and names every problem", () => {
  const empty = JSON.parse(JSON.stringify(PRODUCTION));
  empty.hub.origin = "";
  empty.desks.care.origin = "";
  const problems = environmentProblems(empty, { strict: true });
  assert.equal(problems.length, 2);
  assert.ok(problems.some((p) => /hub\.origin is empty/.test(p)));
  assert.ok(problems.some((p) => /desks\.care\.origin is empty/.test(p)));
  assert.throws(() => loadEnvironment(JSON.stringify(empty), "production"), /hub\.origin is empty/);
});

test("config: two sites with the same origin are refused", () => {
  const same = JSON.parse(JSON.stringify(PRODUCTION));
  same.desks.care.origin = same.desks.hazard.origin;
  assert.ok(environmentProblems(same, { strict: true }).some((p) => /same origin/.test(p)));
});

test("config: the environment file must name the environment it is loaded as", () => {
  assert.throws(() => loadEnvironment(JSON.stringify(PRODUCTION), "local"), /says environment "production"/);
});

test("config: the local file is valid, and the committed files are exactly what the generator writes", async () => {
  const env = loadEnvironment(readRepo("config/environments/local.json"), "local");
  const files = await generatedFiles(env, readRepo);
  for (const [rel, wanted] of files) {
    if (wanted.kind === "text") assert.equal(readRepo(rel), wanted.value, `${rel} differs from the local config`);
    else assert.deepEqual(JSON.parse(readRepo(rel)), wanted.value, `${rel} differs from the local config`);
  }
});

test("config: production output has no local address anywhere it is written", async () => {
  const files = await generatedFiles(PRODUCTION, readRepo);
  for (const [rel, wanted] of files) {
    const text = wanted.kind === "text" ? wanted.value : JSON.stringify(wanted.value);
    assert.doesNotMatch(text, /localhost|127\.0\.0\.1|8790|8792|8793|8794/, `${rel} still has a local address`);
  }
  const manifest = files.get(`${SITES.hub}/agent-manifest.json`).value;
  assert.equal(manifest.llm_router.base_url, `${PRODUCTION.hub.origin}/api/llm`);
  assert.deepEqual(manifest.allowed_peers, [PRODUCTION.desks.hazard.origin, PRODUCTION.desks.shelter.origin, PRODUCTION.desks.care.origin]);
  const hub = files.get(`${SITES.hub}/hub-config.json`).value;
  assert.equal(hub.desks.hazard.link, `${PRODUCTION.desks.hazard.origin}/hazard_desk`);
  const registry = files.get("config/registry.json").value;
  assert.deepEqual(registry.desks.map((d) => d.origin), [PRODUCTION.desks.hazard.origin, PRODUCTION.desks.shelter.origin, PRODUCTION.desks.care.origin]);
  const network = files.get(`${SITES.hub}/lantern_hub.network.json`).value;
  assert.ok(network.includes(`"${PRODUCTION.desks.shelter.origin}/shelter_desk"`), "the network names the shelter desk at its production origin");
});

test("config: the hocon's partner URLs are rewritten, and a missing desk URL stops the build", async () => {
  const badHocon = readRepo(`${SITES.hub}/lantern_hub.hocon`).replace(/"https?:\/\/[^"\s]+\/care_desk"/g, '"gone"');
  const read = (/** @type {string} */ rel) => (rel === `${SITES.hub}/lantern_hub.hocon` ? badHocon : readRepo(rel));
  await assert.rejects(generatedFiles(PRODUCTION, read), /names no partner URL for care_desk/);
});

test("vercel: every site's vercel.json carries the CORS value from the config and a build step that needs LANTERN_ENV", () => {
  for (const site of Object.keys(SITES)) {
    const config = vercelConfig(site, PRODUCTION);
    const cors = config.headers[0].headers[0];
    assert.equal(cors.key, "Access-Control-Allow-Origin");
    assert.equal(cors.value, "*");
    assert.match(config.buildCommand, /^node \.\.\/\.\.\/tools\/gen-config\.mjs --env "\$\{LANTERN_ENV:\?/, "buildCommand resolves from sites/<name> to repo root tools/gen-config.mjs");
    assert.ok(config.headers.some((h) => h.source === "/runtime/sandbox-worker.js" && h.headers.some((x) => x.key === "Content-Security-Policy")), `${site}: sandbox-worker CSP`);
    assert.ok(config.headers.some((h) => h.source === "/" && h.headers.some((x) => x.key === "Content-Security-Policy" && /frame-ancestors 'none'/.test(x.value))), `${site}: top-level frame-ancestors`);
    assert.ok(!config.headers.some((h) => h.source.includes("bridge") && h.headers.some((x) => x.key === "X-Frame-Options" || /frame-ancestors/.test(x.value))), `${site}: bridge stays frameable`);
    assert.equal(config.outputDirectory, ".");
  }
  for (const site of Object.keys(SITES)) {
    const withCors = vercelConfig(site, PRODUCTION).headers.filter((h) => h.headers.some((x) => x.key === "Access-Control-Allow-Origin"));
    assert.ok(withCors.length >= 5, `${site}: the public files are listed`);
    assert.ok(withCors.every((h) => !h.source.includes(":path*")), `${site}: CORS is set on named files only, never on the API routes`);
  }
  assert.ok(vercelConfig("hub", PRODUCTION).headers.some((h) => h.source === "/lantern_hub.network.json"), "the hub's network file is public");
  assert.ok(vercelConfig("care", PRODUCTION).headers.some((h) => h.source === "/care_desk.network.json"), "the care desk's network file is public");
  assert.deepEqual(vercelConfig("hub", PRODUCTION).rewrites, [{ source: "/api/llm/:path*", destination: "/api/llm?route=:path*" }]);
  assert.equal(vercelConfig("hazard", PRODUCTION).rewrites, undefined, "only the hub has a proxy route to rewrite");
});

test("vercel: the committed vercel.json files are the ones the generator writes", async () => {
  const files = await generatedFiles(localEnv, readRepo);
  for (const site of Object.keys(SITES)) {
    const rel = `${SITES[site]}/vercel.json`;
    assert.deepEqual(JSON.parse(readRepo(rel)), files.get(rel).value, rel);
  }
});

test("config: placeholder production origins and custom cors.publicRead propagate to all generated files", async () => {
  const custom = {
    ...PRODUCTION,
    cors: { publicRead: PRODUCTION.hub.origin },
  };
  const files = await generatedFiles(custom, readRepo);
  assert.equal(files.size, 9);
  for (const site of Object.keys(SITES)) {
    const config = files.get(`${SITES[site]}/vercel.json`).value;
    const corsHeaders = config.headers.flatMap((h) => h.headers.filter((x) => x.key === "Access-Control-Allow-Origin"));
    assert.ok(corsHeaders.length >= 5, `${site}: expected >= 5 CORS rules`);
    assert.ok(corsHeaders.every((x) => x.value === PRODUCTION.hub.origin), `${site}: custom cors.publicRead must propagate`);
  }
});
