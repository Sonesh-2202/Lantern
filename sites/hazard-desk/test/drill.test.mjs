// DRILL on the hazard desk, offline. Proves that drill answers come only from fixtures,
// carry the DRILL marker, and never appear without ?drill=1.
// Run from the repository root: node --test "sites/hazard-desk/test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import handler, { buildFacts, loadConfig } from "../api/alerts.js";
import { alertReadDefinition } from "../shared/alert-read.js";
import { DRILL_SCENARIOS, geohashEncode } from "../lib/index.js";

const FIXTURES = new URL("../../../packages/core/test/fixtures/", import.meta.url);
const fixture = (/** @type {string} */ name) => readFileSync(new URL(name, FIXTURES), "utf8");
const NOW = Date.parse("2026-12-18T05:45:00Z");
const CHENNAI = geohashEncode(13.0827, 80.2707, 5);

/** A fetch that serves only the NWS fixture, so a live read has real content to leak. */
function liveStub() {
  const nws = fixture("nws-feature.json");
  const collection = JSON.parse(nws).type === "Feature" ? { type: "FeatureCollection", features: [JSON.parse(nws)] } : JSON.parse(nws);
  return async (/** @type {string} */ url) => (url.includes("api.weather.gov") ? new Response(JSON.stringify(collection), { status: 200 }) : new Response("not found", { status: 404 }));
}

/** A fetch that must never be called. */
const noNetwork = async (/** @type {string} */ url) => { throw new Error(`drill must not read a feed: ${url}`); };

/** A mock Vercel request and response. */
function call(/** @type {string} */ url) {
  const res = { statusCode: 0, headers: /** @type {Record<string, string>} */ ({}), body: "", setHeader(/** @type {string} */ k, /** @type {string} */ v) { this.headers[k] = v; }, end(/** @type {string} */ b) { this.body = b ?? ""; } };
  return handler({ method: "GET", url }, res).then(() => res);
}

test("desk drill: the drill scenarios match the core list", () => {
  assert.deepEqual([...DRILL_SCENARIOS], ["cyclone", "flood"]);
});

test("desk drill: without drill, a scenario does nothing, and no DRILL data can appear", async () => {
  const live = await buildFacts({ cell: CHENNAI, fetchImpl: liveStub(), now: NOW, drill: false, scenario: "cyclone", config: loadConfig() });
  assert.equal(live.status, 200);
  assert.equal(Object.hasOwn(/** @type {any} */ (live.body), "drill"), false);
  assert.doesNotMatch(JSON.stringify(live.body), /DRILL|drill/);
});

test("desk drill: with drill=1 and a scenario, the answer is fixtures only: no feed is read", async () => {
  for (const scenario of DRILL_SCENARIOS) {
    const answer = await buildFacts({ cell: CHENNAI, fetchImpl: noNetwork, now: NOW, drill: true, scenario, config: loadConfig() });
    assert.equal(answer.status, 200, scenario);
    const body = /** @type {any} */ (answer.body);
    assert.deepEqual({ label: body.drill.label, scenario: body.drill.scenario }, { label: "DRILL", scenario });
    assert.ok(body.alerts.length >= 1);
    for (const a of body.alerts) {
      assert.equal(a.drill, true);
      assert.match(a.event, /^DRILL: /);
    }
    assert.equal(answer.headers["Cache-Control"], "no-store", "drill is never cached");
  }
});

test("desk drill: a drill request needs a known scenario", async () => {
  const none = await buildFacts({ cell: CHENNAI, fetchImpl: noNetwork, now: NOW, drill: true, scenario: null, config: loadConfig() });
  assert.equal(none.status, 400);
  const wrong = await buildFacts({ cell: CHENNAI, fetchImpl: noNetwork, now: NOW, drill: true, scenario: "tsunami", config: loadConfig() });
  assert.equal(wrong.status, 400);
  assert.match(/** @type {any} */ (wrong.body).reason, /scenario=cyclone or scenario=flood/);
});

test("desk drill: the Vercel handler serves drill only on ?drill=1", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = liveStub();
  try {
    const withoutDrill = await call(`/api/alerts?cell=${CHENNAI}&scenario=cyclone`);
    assert.equal(withoutDrill.statusCode, 200);
    assert.doesNotMatch(withoutDrill.body, /DRILL|drill/);
    const badFlag = await call(`/api/alerts?cell=${CHENNAI}&drill=yes&scenario=cyclone`);
    assert.doesNotMatch(badFlag.body, /DRILL|drill/, "only the exact value 1 turns drill on");
  } finally {
    globalThis.fetch = original;
  }
  globalThis.fetch = noNetwork;
  try {
    const drill = await call(`/api/alerts?cell=${CHENNAI}&drill=1&scenario=flood`);
    assert.equal(drill.statusCode, 200);
    assert.match(drill.body, /"label":"DRILL"/);
  } finally {
    globalThis.fetch = original;
  }
});

test("desk drill: the bridge read takes a scenario only to rehearse, and says it is drill", async () => {
  const def = alertReadDefinition({ availability: "bridge", callerOrigins: ["*"] });
  assert.equal(def.effect, "read");
  assert.deepEqual(def.inputSchema.properties.scenario.enum, [...DRILL_SCENARIOS]);
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (/** @type {string} */ url) => {
    seen.push(String(url));
    const body = url.includes("drill=1") ? await buildFacts({ cell: CHENNAI, fetchImpl: noNetwork, now: NOW, drill: true, scenario: "flood", config: loadConfig() }).then((a) => a.body) : {};
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const drill = /** @type {any} */ (await def.execute({ cell: CHENNAI, scenario: "flood" }, {}));
    assert.equal(drill.ok, true);
    assert.equal(drill.drill.label, "DRILL");
    assert.match(seen[0], /drill=1&scenario=flood/);
    const live = /** @type {any} */ (await def.execute({ cell: CHENNAI }, {}));
    assert.equal(live.drill, null);
    assert.doesNotMatch(seen[1], /drill=/);
    const bad = /** @type {any} */ (await def.execute({ cell: CHENNAI, scenario: "tsunami" }, {}));
    assert.equal(bad.ok, false);
    assert.equal(seen.length, 2, "a refused scenario makes no request");
  } finally {
    globalThis.fetch = original;
  }
});
