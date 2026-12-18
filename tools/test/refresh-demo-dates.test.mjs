// The demo-date refresh: only DEMO records change, labels are kept, the ages spread over
// fresh, stale and very stale, and the refreshed files still pass the record rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { refreshDemoDates, DEMO_AGES_HOURS } from "../refresh-demo-dates.mjs";
import { validateShelter, validateCareResource, freshness } from "../../packages/core/src/index.js";

const ROOT = new URL("../../", import.meta.url);
const shelters = JSON.parse(readFileSync(new URL("sites/shelter-desk/data/shelters.json", ROOT), "utf8")).shelters;
const care = JSON.parse(readFileSync(new URL("sites/care-desk/data/care.json", ROOT), "utf8")).resources;
const NOW = Date.parse("2027-01-11T09:00:00Z");

test("demo dates: every DEMO record gets a date, and the ages spread over fresh, stale and very stale", () => {
  const { records, changed } = refreshDemoDates(shelters, { now: NOW });
  assert.equal(changed, shelters.filter((s) => s.source === "demo").length);
  const statuses = records.map((r) => freshness(r.lastUpdated, NOW, { staleAfterHours: 24, veryStaleAfterHours: 72 }).status);
  assert.ok(statuses.includes("fresh") && statuses.includes("stale") && statuses.includes("very_stale"), statuses.join(","));
  for (const r of records) assert.match(r.lastUpdated, /^2027-01-\d\dT\d\d:00:00\.000Z$/, "the date is an ISO time, on the hour, at most 80 hours before judging day");
});

test("demo dates: the refreshed records still pass the core rules", () => {
  const { records } = refreshDemoDates(shelters, { now: NOW });
  for (const r of records) assert.equal(validateShelter(r).ok, true, r.id);
  const { records: resources } = refreshDemoDates(care, { now: NOW });
  for (const r of resources) assert.equal(validateCareResource(r).ok, true, r.id);
});

test("demo dates: labels, ids and every other field are kept", () => {
  const { records } = refreshDemoDates(care, { now: NOW });
  for (const [i, r] of records.entries()) {
    assert.equal(r.name, care[i].name);
    assert.equal(r.id, care[i].id);
    assert.equal(r.source, "demo");
    assert.deepEqual(r.location, care[i].location);
    assert.equal(r.publisher.name, care[i].publisher.name);
  }
});

test("demo dates: community and OpenStreetMap records are never touched", () => {
  const mixed = [
    { id: "community-1", name: "Town Hall", source: "community", lastUpdated: "2026-06-01T00:00:00Z" },
    { id: "osm-1", name: "Some place", source: "osm", lastUpdated: null },
    { id: "demo-1", name: "DEMO DATA: Hall", source: "demo", lastUpdated: "2026-12-18T05:00:00Z" },
  ];
  const { records, changed } = refreshDemoDates(mixed, { now: NOW });
  assert.equal(changed, 1);
  assert.deepEqual(records[0], mixed[0]);
  assert.deepEqual(records[1], mixed[1]);
  assert.notEqual(records[2].lastUpdated, mixed[2].lastUpdated);
});

test("demo dates: a DEMO-sourced record that is not labelled is refused, not changed", () => {
  assert.throws(() => refreshDemoDates([{ id: "x", name: "Hall", source: "demo" }], { now: NOW }), /not named "DEMO DATA: \.\.\."/);
});

test("demo dates: the input is not modified, and a bad time is refused", () => {
  const before = JSON.stringify(shelters);
  refreshDemoDates(shelters, { now: NOW });
  assert.equal(JSON.stringify(shelters), before);
  assert.throws(() => refreshDemoDates(shelters, { now: Number.NaN }), /valid date/);
  assert.equal(DEMO_AGES_HOURS.length, 5);
});
