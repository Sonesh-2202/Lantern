// The plan pack: printable HTML and offline JSON from one contract, escaped, dated, and
// carrying the OpenStreetMap credit when OpenStreetMap data is in the plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPlan, classifySituation, validateHousehold, planPackFiles, escapeHtml, PLAN_PACK_KIND,
  PLAN_PACK_VERSION, OSM_ATTRIBUTION, readShelterFacts, toShelterFacts, templateText,
} from "../src/index.js";
import { richHousehold } from "./helpers.mjs";
import { NOW, hazardFacts, shelterFacts, careFacts, shelters } from "./scenario.mjs";

const CHENNAI_REGION = { timeZone: "Asia/Kolkata", emergencyNumber: "112" };

/** @param {Record<string, unknown>} [overrides] */
function householdWith(overrides = {}) {
  const v = validateHousehold(richHousehold(overrides));
  if (!v.ok) throw new Error(v.errors.map((e) => e.message).join());
  return v.household;
}

/** @param {string} lang @param {object} [shelters] */
function planFor(lang = "en", shelters = shelterFacts().facts, householdOverrides = {}) {
  const household = householdWith({ preferredLanguage: lang, ...householdOverrides });
  const plan = buildPlan({
    now: NOW, household, triage: classifySituation("Water is rising in our street", { powerDependent: 1 }),
    hazards: hazardFacts().facts, shelters, care: careFacts().facts, region: CHENNAI_REGION,
  });
  return { plan, household };
}

test("pack: the contract is versioned and says when it was prepared and that it may be out of date", () => {
  const { plan, household } = planFor("en");
  const { contract } = planPackFiles({ plan, household });
  assert.equal(contract.kind, PLAN_PACK_KIND);
  assert.equal(contract.version, PLAN_PACK_VERSION);
  assert.equal(contract.preparedAt, plan.createdAt);
  assert.match(contract.notice, /^Prepared at 18 Dec 1\d:\d\d\. This may be out of date\./);
  assert.equal(contract.includesDemoData, true, "DEMO records are still labelled in the pack");
  assert.equal(contract.drill, null);
});

test("pack: the printable page is one self-contained document with the stale notice, no scripts and no outside files", () => {
  const { plan, household } = planFor("en");
  const { html } = planPackFiles({ plan, household });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /This may be out of date\. Check official warnings before you act\./);
  assert.match(html, /<h2>Leave by<\/h2>/);
  assert.match(html, /<h2>Chosen shelter<\/h2>/);
  assert.match(html, /Riverside School/);
  assert.match(html, /Emergency number: 112/);
  assert.match(html, /DEMO DATA: fictional records/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<(img|link|iframe|object)\b/i, "nothing loads from outside the page");
  assert.doesNotMatch(html, /src=/i);
});

test("pack: the leave-by time comes with its assumptions and unknowns", () => {
  const { plan, household } = planFor("en");
  const { contract, html } = planPackFiles({ plan, household });
  assert.ok(contract.leaveBy, "a leave-by time is in the pack");
  assert.ok(contract.leaveBy.assumptions.some((a) => /speed \d/.test(a)), JSON.stringify(contract.leaveBy));
  assert.ok(contract.leaveBy.assumptions.some((a) => /15 minutes to get ready/.test(a)));
  assert.match(html, /Assumptions behind the time/);
  assert.match(html, /speed \d/);
});

test("pack: household contacts are listed only when they are chosen for check-in, and their text is escaped", () => {
  const contacts = [
    { id: "c1", name: "<img src=x onerror=alert(1)>Grandma", channel: "sms", value: "+91 98400 12345" },
    { id: "c2", name: "Not checked in", channel: "email", value: "other@example.org" },
  ];
  const { plan, household } = planFor("en", shelterFacts().facts, { contacts, checkin: { contactIds: ["c1"] } });
  const { contract, html } = planPackFiles({ plan, household });
  assert.equal(contract.contacts.length, 1);
  assert.doesNotMatch(html, /other@example\.org/);
  assert.doesNotMatch(html, /<img/i, "the name is escaped, not rendered");
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;Grandma/);
});

test("pack: escaping covers every special character", () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  assert.equal(escapeHtml(null), "");
});

test("pack: the JSON is the same data as the contract, and parses back", () => {
  const { plan, household } = planFor("en");
  const files = planPackFiles({ plan, household });
  assert.deepEqual(JSON.parse(files.json), JSON.parse(JSON.stringify(files.contract)));
  assert.match(files.json, /"sources": \[/);
  assert.match(files.json, /"checkedAtText"/);
});

test("pack: a German household gets German wording, and no English section titles", () => {
  const { plan, household } = planFor("de");
  const { contract, html } = planPackFiles({ plan, household });
  assert.equal(contract.language, "de");
  assert.match(contract.notice, /möglicherweise veraltet/);
  assert.match(html, /<html lang="de">/);
  assert.match(html, /<h2>Abfahrt spätestens<\/h2>/);
  assert.doesNotMatch(html, /<h2>Leave by<\/h2>/);
});

test("pack: OpenStreetMap data carries the ODbL credit on the page and in the data", () => {
  const osm = shelterFacts().facts;
  const first = osm.matches[0];
  // The chosen place is an OpenStreetMap place, so the credit is needed.
  first.source = "osm";
  first.publisher = "OpenStreetMap contributors";
  const { plan, household } = planFor("en", osm);
  assert.deepEqual(plan.attribution, [OSM_ATTRIBUTION]);
  const { contract, html } = planPackFiles({ plan, household });
  assert.deepEqual(contract.attribution, [OSM_ATTRIBUTION]);
  assert.match(html, /© OpenStreetMap contributors \(ODbL\)/);
  assert.match(html, /openstreetmap\.org\/copyright/);
  assert.match(templateText(plan), /Map data: © OpenStreetMap contributors \(ODbL\)\./);
});

test("pack: a plan without OpenStreetMap data carries no OpenStreetMap credit", () => {
  const community = shelterFacts().facts;
  community.matches = community.matches.filter((m) => m.source !== "osm");
  const { plan, household } = planFor("en", community);
  assert.deepEqual(plan.alternatives.map((a) => a.source).filter((s) => s === "osm"), []);
  assert.deepEqual(plan.attribution, []);
  assert.doesNotMatch(planPackFiles({ plan, household }).html, /OpenStreetMap/);
});

test("pack: an OpenStreetMap place shown only as an alternative still carries the credit", () => {
  const mixed = shelterFacts().facts;
  // The first match is the chosen place; the second is always listed as an alternative.
  mixed.matches[1].source = "osm";
  const { plan } = planFor("en", mixed);
  assert.equal(plan.destination.id, mixed.matches[0].id, "the community shelter is chosen");
  assert.equal(plan.alternatives[0].source, "osm", "the OpenStreetMap place is listed as an alternative");
  assert.deepEqual(plan.attribution, [OSM_ATTRIBUTION]);
});

test("attribution: a desk's facts carry the credit for OpenStreetMap records, and the reader restores it when the desk drops it", () => {
  const osmPlace = { ...shelters()[0], id: "osm-1", source: "osm", publisher: { name: "OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright" } };
  const facts = toShelterFacts({
    fetchedAt: NOW,
    coverage: { status: "osm", note: "Live OpenStreetMap data (unverified)." },
    matches: [{ shelter: osmPlace, distanceKm: 1, freshness: { status: "unknown", ageHours: null }, flags: [], unknowns: [], explanation: "x" }],
  });
  assert.equal(facts.attribution, OSM_ATTRIBUTION);
  const dropped = JSON.parse(JSON.stringify(facts));
  delete dropped.attribution;
  dropped.matches = dropped.matches.map((m) => ({ ...m, source: "osm" }));
  const read = readShelterFacts(dropped);
  assert.equal(read.ok, true);
  if (read.ok) assert.equal(read.facts.attribution, OSM_ATTRIBUTION, "the reader derives the credit from the records");
  const curated = readShelterFacts({ v: 1, fetchedAt: NOW, coverage: { status: "curated" }, matches: [] });
  if (curated.ok) assert.equal(curated.facts.attribution, null);
});
