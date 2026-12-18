// shelters.js, care.js, osm.js, route.js and classify.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateShelter, matchShelters, validateCareResource, matchCare, overpassQuery, normaliseOverpass, OSM_LABEL,
  estimateTimeToLeave, classifySituation, normaliseTriage, deskCalls,
} from "../src/index.js";
import { fixtureJson, CHENNAI } from "./helpers.mjs";
import { NOW, RAW_SHELTERS, shelters, careResources } from "./scenario.mjs";

const constraints = { origin: CHENNAI, partySize: 3, wheelchair: true, medicalPower: true, refrigeration: true, pets: 1, languages: ["ta"], vehicle: false, mobility: /** @type {const} */ ("wheelchair") };

test("shelters: validation cleans text and refuses broken records", () => {
  const v = validateShelter({ ...RAW_SHELTERS[0], name: "Riverside\u0000 School\u202E", contact: { url: "javascript:alert(1)" } });
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.shelter.name, "Riverside School");
    assert.equal(v.shelter.contact.url, null);
  }
  const bad = validateShelter({ id: "x y", name: "", location: { lat: 999 }, status: "maybe", source: "rumour" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.ok(bad.errors.length >= 5);
});

test("shelters: hard safety needs exclude only on a recorded 'no'; unknowns rank lower and are flagged", () => {
  const { matches, excluded } = matchShelters(constraints, shelters(), { now: NOW });
  assert.deepEqual(matches.map((m) => m.shelter.id), ["riverside-school", "temple-hall"]);
  const why = Object.fromEntries(excluded.map((e) => [e.id, e.reasons.join("; ")]));
  assert.match(why["closed-hall"], /closed/);
  assert.match(why["stairs-centre"], /not wheelchair accessible/);
  assert.match(why["dark-hall"], /no power for medical devices/);
  assert.match(why["far-away"], /more than 50 km/);
  assert.match(why["tiny-hall"], /2 places free, 3 needed/);
  const temple = matches[1];
  assert.ok(temple.flags.some((f) => /^STALE: updated 30 h ago/.test(f)));
  assert.ok(temple.flags.includes("pets not accepted"));
  assert.ok(temple.unknowns.includes("wheelchair access"));
  assert.match(matches[0].explanation, /^Riverside School: 1\.0 km away in a straight line, reported open, 40 places reported free, wheelchair access: yes, power for devices: generator, pets: accepted, updated 2 h ago by Ward 12 Relief Committee \(DEMO DATA\)\./);
  assert.ok(matches[0].flags.includes("DEMO DATA") === false, "community record");
});

test("shelters: without a vehicle, far shelters are flagged as far on foot", () => {
  const { matches } = matchShelters({ ...constraints, wheelchair: false, medicalPower: false, mobility: "limited" }, shelters(), { now: NOW });
  const temple = matches.find((m) => m.shelter.id === "temple-hall");
  const school = matches.find((m) => m.shelter.id === "riverside-school");
  assert.ok(temple?.flags.some((f) => /^about 1\.6 km, which is far on foot/.test(f)), "1.6 km is far for limited mobility (range 1 km)");
  assert.equal(school?.flags.some((f) => /far on foot/.test(f)), false, "1.0 km is within range");
});

test("care: nearest per kind, closed excluded, stale and power flags", () => {
  const { byKind, missingKinds } = matchCare({ origin: CHENNAI, kinds: ["hospital", "pharmacy", "power_backup", "oxygen_supplier"], medicalPower: true }, careResources(), { now: NOW });
  assert.deepEqual(byKind.hospital.map((m) => m.resource.id), ["gh-1"]);
  assert.deepEqual(byKind.power_backup.map((m) => m.resource.id), ["pb-1"]);
  assert.ok(byKind.pharmacy[0].flags.some((f) => /^STALE/.test(f)));
  assert.ok(byKind.pharmacy[0].flags.includes("backup power: unknown"));
  assert.ok(byKind.hospital[0].flags.includes("DEMO DATA"));
  assert.deepEqual(missingKinds, ["oxygen_supplier"]);
  assert.equal(validateCareResource({ ...careResources()[0], kind: "spa" }).ok, false);
});

test("osm: query building and unverified normalisation, bus stops ignored", () => {
  const q = overpassQuery({ center: CHENNAI, radiusKm: 3, kinds: ["shelter", "hospital", "oxygen_supplier"] });
  assert.match(q, /^\[out:json\]\[timeout:20\];\(/);
  assert.match(q, /nwr\["amenity"="hospital"\]\(around:3000,13\.083,80\.271\);/);
  assert.doesNotMatch(q, /oxygen/, "not reliably mapped, not queried");
  assert.throws(() => overpassQuery({ center: CHENNAI, radiusKm: 3, kinds: ["oxygen_supplier"] }));
  const { shelters: s, care, skipped } = normaliseOverpass(fixtureJson("overpass.json"));
  assert.deepEqual(s.map((x) => x.id), ["osm-way-202", "osm-node-505"]);
  assert.deepEqual(care.map((x) => [x.id, x.kind]), [["osm-node-101", "hospital"], ["osm-node-303", "pharmacy"]]);
  assert.equal(skipped, 3, "bus stop, element without coordinates, unknown element type");
  assert.ok(s.every((x) => x.source === "osm" && x.status === "unknown" && x.capacity.available === null));
  assert.equal(s[0].accessibility.wheelchair, false);
  assert.equal(care[1].name, "Unnamed pharmacy");
  assert.equal(care[1].hours, "24/7");
  const { matches } = matchShelters({ origin: CHENNAI, partySize: 2 }, s, { now: NOW });
  assert.ok(matches.every((m) => m.flags.some((f) => f.startsWith("UNVERIFIED"))));
  assert.match(OSM_LABEL, /capacity, opening status and backup power unknown/);
});

test("route: transparent bands, assumptions and unknowns", () => {
  const walk = estimateTimeToLeave({ straightLineKm: 2, mode: "walk", mobility: "full", hazardOnset: new Date(NOW + 3 * 3_600_000).toISOString(), now: NOW });
  assert.equal(walk.status, "ok");
  assert.deepEqual(walk.travelMinutes, { low: 26, mid: 37, high: 62 });
  assert.equal(walk.minutesUntilLeaveBy, 180 - 62 - 30);
  assert.equal(walk.leaveBy, new Date(NOW + 88 * 60_000).toISOString());
  assert.ok(walk.assumptions.some((a) => /walk speed 3\.5–5\.5 km\/h/.test(a)));
  assert.ok(walk.assumptions.some((a) => /15 minutes to get ready/.test(a)));
  const late = estimateTimeToLeave({ straightLineKm: 2, mode: "walk", hazardOnset: new Date(NOW + 60 * 60_000).toISOString(), now: NOW });
  assert.equal(late.status, "late");
  const blocked = estimateTimeToLeave({ straightLineKm: 2, mode: "walk", roadBlocked: true, now: NOW });
  assert.equal(blocked.travelMinutes?.high, 93);
  assert.ok(blocked.unknowns.includes("when the hazard arrives"));
  assert.equal(estimateTimeToLeave({ straightLineKm: 2, mode: "walk", mobility: "bedbound", now: NOW }).status, "needs_transport");
  assert.equal(estimateTimeToLeave({ mode: "walk", now: NOW }).status, "unknown");
  assert.deepEqual(estimateTimeToLeave({ straightLineKm: 2, now: NOW }).unknowns, ["how the household will travel"]);
  assert.equal(estimateTimeToLeave({ straightLineKm: 10, mode: "drive", now: NOW }).travelMinutes?.high, 90);
  const unc = estimateTimeToLeave({ straightLineKm: 2, originUncertaintyKm: 3.5, mode: "walk", now: NOW });
  assert.ok((unc.travelMinutes?.high ?? 0) > 62 && (unc.travelMinutes?.low ?? 99) < 26, "uncertain start widens the band");
  assert.ok(unc.assumptions.includes("start point known to ±3.5 km"));
});

test("classify: all-hazards triage with no model", () => {
  const flood = classifySituation("Water is rising fast in our street and we can't walk far");
  assert.deepEqual(flood.types, ["flood"]);
  assert.equal(flood.urgency, "immediate");
  assert.equal(flood.constraints.limitedMobility, true);
  assert.deepEqual(flood.capabilities, ["hazard_check", "shelter_match", "sensor_read", "route_estimate", "family_checkin"]);
  const power = classifySituation("The power just died and grandma's oxygen machine needs electricity", { powerDependent: 1 });
  assert.deepEqual(power.types, ["power_outage", "medical"]);
  assert.equal(power.urgency, "urgent");
  assert.ok(power.capabilities.includes("care_find") && !power.capabilities.includes("shelter_match"));
  const fire = classifySituation("Wildfire smoke nearby and the road is blocked, we have no car");
  assert.deepEqual(fire.types, ["wildfire"]);
  assert.equal(fire.constraints.roadBlocked && fire.constraints.noVehicle, true);
  assert.ok(fire.capabilities.includes("field_report"));
  const quake = classifySituation("After the earthquake there are cracks in the wall");
  assert.deepEqual(quake.types, ["earthquake", "structural"]);
  const trapped = classifySituation("My neighbour is trapped and not breathing");
  assert.equal(trapped.lifeThreat, true);
  assert.equal(trapped.urgency, "immediate");
  assert.deepEqual(classifySituation("Hochwasser in Köln, Überschwemmung im Keller").types, ["flood"]);
  assert.deepEqual(classifySituation("எங்கள் தெருவில் வெள்ளம்").types, ["flood"]);
  assert.deepEqual(classifySituation("बाढ़ आ गई है").types, ["flood"]);
  assert.deepEqual(classifySituation("வெள்ளை சட்டை").types, ["other"], "Tamil for 'white shirt' is not a flood");
  assert.deepEqual(classifySituation("Se fue la luz, apagón total").types, ["power_outage"]);
  const calm = classifySituation("What should I keep at home?");
  assert.deepEqual([calm.types, calm.urgency, calm.capabilities], [["other"], "routine", ["hazard_check"]]);
  assert.equal(classifySituation(undefined).types[0], "other");
});

test("classify: the model can raise urgency but never lower it", () => {
  const floor = classifySituation("Someone is trapped in the basement and water is coming in");
  const proposal = { types: ["flood", "zombie"], urgency: "routine", capabilities: ["care_find", "launch_drones"], lifeThreat: false };
  const t = normaliseTriage(proposal, floor);
  assert.equal(t.urgency, "immediate");
  assert.equal(t.lifeThreat, true);
  assert.ok(t.capabilities.includes("care_find"));
  assert.deepEqual(t.dropped.sort(), ["capability launch_drones", "lower urgency routine (kept immediate)", "type zombie"].sort());
  const raised = normaliseTriage({ urgency: "urgent", types: ["chemical"] }, classifySituation("What should I keep at home?"));
  assert.equal(raised.urgency, "urgent");
  assert.deepEqual(raised.types, ["chemical"]);
  assert.deepEqual(deskCalls(floor).map((c) => `${c.destinationType}:${c.capability}`), ["hazard:hazard_check", "shelter:shelter_match", "sensor:sensor_read"]);
});
