// The care desk, offline. Curated records run for real; the live OpenStreetMap fallback uses a
// stub fetch and the recorded Overpass fixture from packages/core.
// Run from the repository root: node --test "sites/care-desk/test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFind, buildGet, loadData } from "../api/care.js";
import { geohashEncode, readCareFacts } from "../lib/index.js";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const data = loadData();
const HOUSTON = geohashEncode(29.7604, -95.3698, 5);
const JUST_OUTSIDE_CHENNAI = geohashEncode(13.3, 80.27, 5);
const fixture = (name) => readFileSync(new URL(`../../../packages/core/test/fixtures/${name}`, import.meta.url), "utf8");
const overpassFetch = async () => new Response(fixture("overpass.json"), { status: 200 });

/**
 * @param {{status: number, body: any}} answer
 */
function factsOf(answer) {
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const read = readCareFacts(JSON.parse(JSON.stringify(answer.body)));
  if (!read.ok) throw new Error(read.problems.join("; "));
  return read.facts;
}

test("care: curated area answers each kind with DEMO records, and lists a kind with none", async () => {
  const facts = factsOf(await buildFind({ cell: HOUSTON, q: { kinds: "hospital,pharmacy,oxygen_supplier,power_backup" }, now: NOW, data }));
  assert.equal(facts.coverage.status, "demo");
  for (const kind of ["hospital", "pharmacy", "oxygen_supplier", "power_backup"]) {
    assert.ok(facts.matches.some((m) => m.kind === kind), `${kind} is in the answer`);
  }
  for (const m of facts.matches) {
    assert.equal(m.source, "demo");
    assert.match(m.name, /^DEMO DATA:/);
  }
  assert.deepEqual(facts.missingKinds, []);
});

test("care: outside the curated areas, oxygen suppliers and power backup are missing, not invented", async () => {
  const facts = factsOf(await buildFind({ cell: JUST_OUTSIDE_CHENNAI, q: { kinds: "hospital,oxygen_supplier,power_backup", maxDistanceKm: "25" }, now: NOW, data, fetchImpl: overpassFetch }));
  assert.equal(facts.coverage.status, "osm");
  assert.match(facts.coverage.note, /unverified/);
  assert.ok(facts.missingKinds.includes("oxygen_supplier"));
  assert.ok(facts.missingKinds.includes("power_backup"));
  assert.ok(facts.matches.every((m) => m.source === "osm"));
  assert.ok(facts.matches.some((m) => m.kind === "hospital"), "the OSM hospital is listed");
});

test("care: no kind asked for is refused, and a bad kind is ignored", async () => {
  assert.equal((await buildFind({ cell: HOUSTON, q: { kinds: "" }, now: NOW, data })).status, 400);
  assert.equal((await buildFind({ cell: HOUSTON, q: { kinds: "dentist" }, now: NOW, data })).status, 400);
  assert.equal((await buildFind({ cell: "gc;", q: { kinds: "hospital" }, now: NOW, data })).status, 400);
});

test("care: get returns one curated resource by id; unknown ids are refused", () => {
  const found = buildGet({ id: "demo-koeln-stromstation", now: NOW, data });
  assert.equal(found.status, 200);
  assert.equal(readCareFacts(JSON.parse(JSON.stringify(found.body))).ok, true);
  assert.equal(buildGet({ id: "not-a-resource", now: NOW, data }).status, 404);
});
