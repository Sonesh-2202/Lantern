// The shelter desk, offline. Curated records and the DEMO store run for real; the live
// OpenStreetMap fallback uses a stub fetch and the recorded Overpass fixture from packages/core.
// Run from the repository root: node --test "sites/shelter-desk/test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFind, buildGet, constraintsFrom, loadData } from "../api/shelters.js";
import { buildAction } from "../api/shelter-actions.js";
import { addHold, addReport, HOLD_MS, REPORT_MS } from "../server/store.js";
import { geohashEncode, readShelterFacts } from "../lib/index.js";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const data = loadData();
const HOUSTON = geohashEncode(29.7604, -95.3698, 5);
const COLOGNE = geohashEncode(50.9375, 6.9603, 5);
// North of the Chennai box (its top edge is 13.25), and within 25 km of the fixture records.
const JUST_OUTSIDE_CHENNAI = geohashEncode(13.3, 80.27, 5);
const fixture = (name) => readFileSync(new URL(`../../../packages/core/test/fixtures/${name}`, import.meta.url), "utf8");
const overpassFetch = async () => new Response(fixture("overpass.json"), { status: 200 });
const failingFetch = async () => new Response("busy", { status: 504 });

/**
 * Parse a 200 answer with the hub-side reader, failing the test if the desk's facts are not valid.
 * @param {{status: number, body: any}} answer
 */
function factsOf(answer) {
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const read = readShelterFacts(JSON.parse(JSON.stringify(answer.body)));
  if (!read.ok) throw new Error(read.problems.join("; "));
  return read.facts;
}

test("shelters: curated area answers with its own DEMO records, labelled, and needs filter them", async () => {
  const facts = factsOf(await buildFind({ cell: HOUSTON, q: { cell: HOUSTON, partySize: "2", wheelchair: "1" }, now: NOW, data }));
  assert.equal(facts.coverage.status, "demo");
  assert.ok(facts.matches.length >= 1);
  for (const m of facts.matches) {
    assert.equal(m.source, "demo");
    assert.match(m.name, /^DEMO DATA:/);
    assert.notEqual(m.status, "closed", "a closed shelter is never offered");
  }
  assert.ok(facts.matches.some((m) => m.id === "demo-houston-community-hall"));
});

test("shelters: the constraints parse, and a bad party size falls back to one", () => {
  const origin = { lat: 1, lon: 1 };
  const c = constraintsFrom({ partySize: "0", wheelchair: "1", medicalPower: "false", pets: "3" }, origin, 2);
  assert.equal(c.partySize, 1);
  assert.equal(c.wheelchair, true);
  assert.equal(c.medicalPower, false);
  assert.equal(c.pets, 3);
  assert.equal(c.stepFree, undefined, "an absent need stays absent, never false");
});

test("shelters: a hold takes places off the free count that later searches see", async () => {
  const before = factsOf(await buildFind({ cell: HOUSTON, q: {}, now: NOW, data }));
  const school = before.matches.find((m) => m.id === "demo-houston-eastside-school");
  assert.equal(school.availablePlaces, 10);
  const answer = buildAction({ body: { op: "hold", shelterId: "demo-houston-eastside-school", partySize: 4 }, now: NOW, data });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.demo, true);
  const after = factsOf(await buildFind({ cell: HOUSTON, q: {}, now: NOW, data }));
  assert.equal(after.matches.find((m) => m.id === "demo-houston-eastside-school").availablePlaces, 6);
});

test("shelters: a ground report is shown on later searches, and a full report closes the places", async () => {
  const roadBlocked = buildAction({ body: { op: "report", shelterId: "demo-houston-community-hall", reportType: "road_blocked" }, now: NOW, data });
  assert.equal(roadBlocked.status, 200);
  const hall = factsOf(await buildFind({ cell: HOUSTON, q: {}, now: NOW, data })).matches.find((m) => m.id === "demo-houston-community-hall");
  assert.ok(hall.flags.some((f) => f.startsWith("DEMO ground report: road blocked nearby")));
  const full = buildAction({ body: { op: "report", shelterId: "demo-koeln-schulturnhalle-sued", reportType: "shelter_full" }, now: NOW, data });
  assert.equal(full.status, 200);
  // A full shelter is not offered by a search, but get_shelter still reports its status.
  const cologne = factsOf(await buildFind({ cell: COLOGNE, q: {}, now: NOW, data })).matches;
  assert.equal(cologne.find((m) => m.id === "demo-koeln-schulturnhalle-sued"), undefined, "a full shelter is not offered");
  const byId = factsOf(buildGet({ id: "demo-koeln-schulturnhalle-sued", now: NOW, data }));
  assert.equal(byId.matches[0].status, "full");
  assert.equal(byId.matches[0].availablePlaces, 0);
});

test("shelters: outside the curated areas, live OpenStreetMap records are unverified, with unknown capacity", async () => {
  const facts = factsOf(await buildFind({ cell: JUST_OUTSIDE_CHENNAI, q: { maxDistanceKm: "25" }, now: NOW, data, fetchImpl: overpassFetch }));
  assert.equal(facts.coverage.status, "osm");
  assert.match(facts.coverage.note, /unverified/);
  assert.ok(facts.matches.length >= 1, "the fixture's OSM shelters are in reach");
  for (const m of facts.matches) {
    assert.equal(m.source, "osm");
    assert.equal(m.availablePlaces, null, "OSM does not say how many places are free");
  }
});

test("shelters: when OpenStreetMap cannot be read, the answer says so and offers no shelter", async () => {
  const facts = factsOf(await buildFind({ cell: JUST_OUTSIDE_CHENNAI, q: { maxDistanceKm: "25" }, now: NOW, data, fetchImpl: failingFetch }));
  assert.equal(facts.coverage.status, "none");
  assert.deepEqual(facts.matches, []);
});

test("shelters: get returns one curated shelter by id; unknown and OSM-style ids are refused", () => {
  const found = buildGet({ id: "demo-chennai-community-hall-adyar", now: NOW, data });
  assert.equal(found.status, 200);
  assert.equal(readShelterFacts(JSON.parse(JSON.stringify(found.body))).ok, true);
  assert.equal(buildGet({ id: "no-such-id", now: NOW, data }).status, 404);
  assert.equal(buildGet({ id: "osm-node-1", now: NOW, data }).status, 404);
});

test("shelters: the DEMO writes refuse bad input without recording anything", () => {
  const refuse = (body) => buildAction({ body, now: NOW, data });
  assert.equal(refuse({ op: "hold", shelterId: "demo-chennai-stadium-annex", partySize: 2 }).status, 409, "a closed shelter holds nothing");
  assert.equal(refuse({ op: "hold", shelterId: "demo-chennai-govt-school-ground", partySize: 0 }).status, 400);
  assert.equal(refuse({ op: "hold", shelterId: "demo-chennai-govt-school-ground", partySize: 999 }).status, 400);
  assert.equal(refuse({ op: "hold", shelterId: "demo-chennai-mandapam-hall", partySize: 16 }).status, 409, "more than the free places");
  assert.equal(refuse({ op: "report", shelterId: "demo-chennai-mandapam-hall", reportType: "free text is not allowed" }).status, 400);
  assert.equal(refuse({ op: "report", shelterId: "unknown", reportType: "power_out" }).status, 404);
  assert.equal(refuse({ op: "delete", shelterId: "demo-chennai-mandapam-hall" }).status, 400);
});

test("shelters: store entries expire on their own", () => {
  assert.ok(HOLD_MS > 0 && REPORT_MS > HOLD_MS);
  addHold({ id: "old", shelterId: "demo-chennai-mandapam-hall", partySize: 1, createdAt: 0, expiresAt: 1 });
  addReport({ id: "old-r", shelterId: "demo-chennai-mandapam-hall", reportType: "power_out", at: 0, expiresAt: 1 });
  const later = buildGet({ id: "demo-chennai-mandapam-hall", now: NOW, data });
  assert.deepEqual(later.body.matches[0].flags, [], "the expired report and hold add nothing");
});
