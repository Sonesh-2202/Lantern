// registry.js: validation of config/registry.json and which desks cover a point; and the
// coverage field on shelter and care facts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateRegistry, desksFor, toShelterFacts, readShelterFacts, toCareFacts, readCareFacts } from "../src/index.js";

const registry = () => JSON.parse(readFileSync(new URL("../../../config/registry.json", import.meta.url), "utf8"));
const HOUSTON = { lat: 29.7604, lon: -95.3698 };
const CHENNAI = { lat: 13.0827, lon: 80.2707 };
const MID_OCEAN = { lat: 0, lon: -140 };

test("registry: the committed registry is valid", () => {
  assert.deepEqual(validateRegistry(registry()), []);
});

test("registry: bad entries are named, not silently used", () => {
  const bad = registry();
  bad.desks[0].role = "weather";
  bad.desks[0].origin = "http://localhost:8790/path";
  bad.desks[1].id = bad.desks[0].id;
  bad.desks[2].global = false;
  bad.desks[2].regions = [];
  const problems = validateRegistry(bad);
  assert.ok(problems.some((p) => p.startsWith("desks[0].role")));
  assert.ok(problems.some((p) => p.startsWith("desks[0].origin")));
  assert.ok(problems.some((p) => p.includes("duplicate")));
  assert.ok(problems.some((p) => p.includes("needs at least one region")));
});

test("registry: a region box must be south, west, north, east", () => {
  const bad = registry();
  bad.desks[1].regions[0].bbox = [30.1, -95.7, 29.5, -95.0];
  assert.ok(validateRegistry(bad).some((p) => p.includes("bbox")));
});

test("registry: the global desk covers every point; curated areas add their region", () => {
  const r = registry();
  const houston = desksFor(r, HOUSTON, "shelter");
  assert.equal(houston[0].region, null, "the global desk comes first");
  assert.equal(houston[1].region.id, "houston", "then the curated Houston region");
  const sea = desksFor(r, MID_OCEAN, "shelter");
  assert.deepEqual(sea.map((x) => x.desk.id), ["shelter-desk"]);
  assert.deepEqual(desksFor(r, CHENNAI, "hazard").map((x) => x.desk.id), ["hazard-desk"]);
  assert.deepEqual(desksFor(r, { lat: 999, lon: 0 }, "care"), []);
});

test("facts: coverage says where a shelter or care record came from, and an unknown value is 'none'", () => {
  const built = toShelterFacts({ fetchedAt: "2026-12-18T05:00:00Z", coverage: { status: "osm", note: "Live OpenStreetMap" }, matches: [] });
  assert.equal(built.coverage.status, "osm");
  const read = readShelterFacts({ ...built, coverage: { status: "made-up-value", note: "x" } });
  if (!read.ok) throw new Error("facts");
  assert.equal(read.facts.coverage.status, "none");
  const care = toCareFacts({ fetchedAt: "2026-12-18T05:00:00Z", coverage: { status: "curated", note: null }, byKind: {}, missingKinds: ["oxygen_supplier"] });
  const careRead = readCareFacts(JSON.parse(JSON.stringify(care)));
  if (!careRead.ok) throw new Error("care facts");
  assert.equal(careRead.facts.coverage.status, "curated");
  assert.deepEqual(careRead.facts.missingKinds, ["oxygen_supplier"]);
});
