// facts.js, plan.js, verify.js, watch.js and dispatch.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateHousehold, classifySituation, buildPlan, templateText, verifyText, chooseText, extractNumbers, BANNED_PHRASES,
  readHazardFacts, readShelterFacts, toHazardFacts, parseCap, parseAlertingRegister,
  diffHazardFacts, rateOfRise, sensorChanges, destinationChanges, assessEscalation, changeText,
  prepareCheckin, normalisePhone,
} from "../src/index.js";
import { richHousehold, simpleHousehold, fixture } from "./helpers.mjs";
import { NOW, hazardFacts, shelterFacts, careFacts } from "./scenario.mjs";

const CHENNAI_REGION = { timeZone: "Asia/Kolkata", emergencyNumber: "112" };
const household = () => { const v = validateHousehold(richHousehold()); if (!v.ok) throw new Error("household"); return v.household; };

function fullPlan(situation = "Water is rising in our street") {
  const h = household();
  return buildPlan({
    now: NOW, household: h, triage: classifySituation(situation, { powerDependent: 1 }),
    hazards: hazardFacts().facts, shelters: shelterFacts().facts, care: careFacts().facts, region: CHENNAI_REGION,
  });
}

// ---------------- facts ----------------

test("facts: hazard facts survive the trip and lose anything unexpected", () => {
  const read = hazardFacts();
  assert.equal(read.ok, true);
  const a = read.facts.alerts[0];
  assert.match(a.event, /^DEMO DATA: /);
  assert.equal(a.demo, true);
  assert.equal(a.verified, false, "demo alerts are never verified");
  assert.equal(read.facts.flood.label, "Model estimate (GloFAS via Open-Meteo), not a measurement");
});

test("facts: hostile hazard_facts are cleaned, bounded and never trusted blindly", () => {
  const hostile = JSON.parse(JSON.stringify({
    v: 1, cell: "tdr1w; DROP", fetchedAt: "soon",
    alerts: [
      { id: "a1", event: "Flood\u202E", severity: "APOCALYPTIC", urgency: "Immediate", verified: true, authority: null, demo: false, extra: "x" },
      { id: "a2", event: "Tsunami", severity: "Extreme", verified: true, authority: { name: "Fake Agency", oid: "not-an-oid" } },
      { id: "a3", event: "Practice", demo: true, verified: true, authority: { name: "X", oid: "2.49.0.0.840.0" } },
      { event: "no id" },
      ...Array.from({ length: 100 }, (_, i) => ({ id: `bulk-${i}`, event: "e" })),
    ],
    flood: { level: "catastrophic", peak: { discharge: -5 } },
    quakes: [{ magnitude: 99, time: "x" }],
    coverage: { status: "global", feeds: [{ id: "bad id!", authority: "A" }] },
    __proto__: { polluted: true },
  }));
  const r = readHazardFacts(hostile);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const f = r.facts;
  assert.equal(f.cell, null);
  assert.equal(f.fetchedAt, null);
  assert.equal(f.alerts.length, 49, "input is cut to 50 first, then the alert without an id is dropped");
  assert.equal(f.alerts[0].event, "Flood");
  assert.equal(f.alerts[0].severity, "Unknown");
  assert.equal(f.alerts[0].verified, false, "verified needs a named authority");
  assert.equal(Object.hasOwn(f.alerts[0], "extra"), false);
  assert.equal(f.alerts[1].authority, null, "a claimed authority is not trusted without the register");
  assert.equal(f.alerts[2].verified, false);
  assert.match(f.alerts[2].event, /^DEMO DATA: Practice/);
  assert.equal(f.flood.level, "unknown");
  assert.equal(f.flood.peak, null);
  assert.deepEqual(f.quakes, []);
  assert.equal(f.coverage.status, "none");
  assert.equal(f.coverage.feeds[0].id, "unknown");
  assert.ok(r.problems.some((p) => /fetchedAt missing/.test(p)));
  assert.equal(/** @type {any} */ ({}).polluted, undefined);
  assert.equal(readHazardFacts({ v: 2 }).ok, false);
  assert.equal(readHazardFacts("nope").ok, false);
});

// ---------------- plan ----------------

test("plan: full scenario is facts-only, labelled and keeps household data out", () => {
  const plan = fullPlan();
  assert.equal(plan.includesDemoData, true);
  assert.equal(plan.warnings[0].code, "act_now");
  assert.equal(plan.destination?.id, "riverside-school");
  assert.equal(plan.destination?.distanceKm, 1, "distance recomputed locally from the precise location");
  const codes = plan.steps.map((s) => s.code);
  assert.deepEqual(codes, ["follow_official_instruction", "go_to_shelter", "secure_power", "nearest_care", "nearest_care", "prepare_go_bag", "check_in", "keep_watching"]);
  assert.ok(plan.goBag.some((g) => g.item === "device_power") && plan.goBag.some((g) => g.item === "pet_supplies") && plan.goBag.some((g) => g.item === "infant_supplies") && plan.goBag.some((g) => g.item === "waterproof_bags"));
  assert.deepEqual(plan.goBag.find((g) => g.item === "water")?.params, { litres: 27, days: 3 });
  const json = JSON.stringify(plan);
  assert.doesNotMatch(json, /CANARY|98400|mei@example|13\.0827|80\.2707/, "no labels, contacts or coordinates in the plan");
  assert.ok(plan.sources.some((s) => s.kind === "demo"));
  assert.equal(plan.route?.mode, "walk");
  assert.equal(plan.route?.status, "ok");
  assert.ok(plan.route?.unknowns.includes("when the hazard arrives"), "active alert: no invented onset time");
});

test("plan: template text verifies against its own plan and says DEMO DATA", () => {
  const plan = fullPlan();
  const text = templateText(plan);
  assert.match(text, /This plan supports official warnings\. It does not replace them\./);
  assert.match(text, /DEMO DATA is included below/);
  assert.match(text, /Go to Riverside School, 1\.0 km away in a straight line\./);
  assert.match(text, /Ward 12 Power Point offers power backup, 0\.6 km away, phone \+91 44 0000 1111/);
  assert.deepEqual(verifyText(text, plan), { ok: true, problems: [] });
  for (const phrase of BANNED_PHRASES) assert.equal(text.toLowerCase().includes(phrase), false, phrase);
});

test("plan: no alerts is never presented as safety", () => {
  const h = household();
  const plan = buildPlan({ now: NOW, household: h, triage: classifySituation("Is anything happening near us?"), hazards: hazardFacts({ demo: false }).facts, shelters: null, care: null, region: CHENNAI_REGION });
  assert.equal(plan.warnings[0].code, "no_active_alerts");
  const text = templateText(plan);
  assert.match(text, /No active official alerts were found for this area in the connected feeds \(National Disaster Management Authority of India \(SACHET\)\) as of 18 Dec 17:25\. Lantern cannot rule out danger\. If you see danger, act and call 112\./);
  assert.equal(verifyText(text, plan).ok, true);
  assert.equal(plan.includesDemoData, false);
});

test("plan: no coverage, no hazard data and life threat", () => {
  const h = household();
  const none = buildPlan({ now: NOW, household: h, triage: classifySituation("storm coming"), hazards: hazardFacts({ demo: false, coverage: { status: "none", note: "No official CAP alert feed is connected for this area yet.", feeds: [] } }).facts, shelters: null, care: null, region: null });
  assert.equal(none.confidence.level, "low");
  assert.match(templateText(none), /No official CAP alert feed is connected for this area yet\. If you see danger, act and call your local emergency number\./);
  const nothing = buildPlan({ now: NOW, household: h, triage: classifySituation("storm coming"), hazards: null, shelters: null, care: null });
  assert.equal(nothing.warnings[0].code, "hazard_unavailable");
  assert.equal(nothing.confidence.level, "low");
  const threat = buildPlan({ now: NOW, household: h, triage: classifySituation("he is not breathing"), hazards: null, shelters: null, care: null, region: CHENNAI_REGION });
  assert.deepEqual(threat.steps[0], { code: "call_emergency", params: { number: "112" }, sourceIds: [] });
  assert.match(templateText(threat), /1\. If anyone is in danger, call 112 now\./);
});

test("plan: blocked road and full shelter add field-report steps; simple household gets a short bag", () => {
  const v = validateHousehold(simpleHousehold());
  if (!v.ok) throw new Error("household");
  const plan = buildPlan({ now: NOW, household: v.household, triage: classifySituation("flooding and the road is blocked, shelter is full"), hazards: hazardFacts().facts, shelters: shelterFacts({ wheelchair: false, medicalPower: false, refrigeration: false, pets: 0 }).facts, care: null, region: null });
  assert.deepEqual(plan.steps.filter((s) => s.code === "report_field_update").map((s) => s.params.reportType), ["road_blocked", "shelter_full"]);
  assert.equal(plan.route?.mode, "drive");
  assert.equal(plan.goBag.length, 9, "8 basics plus waterproof bags for a flood");
  assert.equal(verifyText(templateText(plan), plan).ok, true);
});

// ---------------- verify ----------------

test("verify: catches missing names, extra places, invented numbers and times, and false safety", () => {
  const plan = fullPlan();
  const good = [
    "DEMO DATA: this is a practice alert. Go to Riverside School, about 1.0 km away.",
    "Ward 12 Power Point has backup power for the medical device. Government General Hospital and Night Pharmacy are the nearest care points.",
    "Follow Lantern demo fixture (not an official authority) instructions. © OpenStreetMap contributors (ODbL).",
  ].join(" ");
  const ok = verifyText(good, plan);
  assert.deepEqual(ok.problems, []);
  const cases = [
    [good.replace("Riverside School", "the school"), "missing_name"],
    [`${good} Temple Hall is another option.`, null],
    [`${good} The Stairs Only Centre is also open.`, null],
    [good.replace("1.0 km", "5 km"), "unknown_number"],
    [`${good} Leave by 13:45.`, "unknown_time"],
    [`${good} You are safe for now.`, "banned_phrase"],
    [`${good} There is NO DANGER.`, "banned_phrase"],
    ["", "empty"],
  ];
  for (const [text, kind] of cases) {
    const r = verifyText(text, plan);
    if (kind === null) continue;
    assert.equal(r.ok, false, String(text).slice(-40));
    assert.ok(r.problems.some((p) => p.kind === kind), `${kind}: ${JSON.stringify(r.problems)}`);
  }
  assert.equal(verifyText(`${good} Temple Hall is another option.`, plan).ok, true, "alternatives in the plan may be mentioned");
  // With looser needs, the desk returns more places than the plan uses.
  const relaxed = buildPlan({ now: NOW, household: household(), triage: classifySituation("Water is rising in our street"), hazards: hazardFacts().facts, shelters: shelterFacts({ wheelchair: false, medicalPower: false, refrigeration: false, pets: 0, mobility: "full" }).facts, care: null, region: CHENNAI_REGION });
  assert.ok(relaxed.facts.otherNames.length > 0, JSON.stringify(relaxed.facts));
  const relaxedText = templateText(relaxed);
  assert.equal(verifyText(relaxedText, relaxed).ok, true);
  const other = relaxed.facts.otherNames.find((n) => !/\d/.test(n)) || "";
  assert.ok(other, JSON.stringify(relaxed.facts.otherNames));
  const extra = verifyText(`${relaxedText}\nOr try ${other}.`, relaxed);
  assert.deepEqual(extra.problems, [{ kind: "extra_name", value: other }], "a known place the plan did not choose");
  assert.deepEqual(extractNumbers("1. Go 2.5 km at 14:05, 3,5 h\n2) then 7"), ["2.5", "3.5", "7"]);
  const chosen = chooseText("You are safe.", plan, templateText);
  assert.equal(chosen.source, "template");
  assert.equal(chooseText(good, plan, templateText).source, "model");
});

// ---------------- watch ----------------

test("watch: new and escalated alerts, river and sensor thresholds, destination changes", () => {
  const calm = hazardFacts({ demo: false }).facts;
  const storm = hazardFacts().facts;
  const first = assessEscalation(diffHazardFacts(calm, storm));
  assert.equal(first.level, "act_now");
  assert.equal(first.prompts[0].code, "new_alert");
  assert.match(changeText(first.prompts[0]), /^DEMO DATA: New Severe alert/);
  const escalated = structuredClone(storm);
  const before = structuredClone(storm);
  before.alerts[0].severity = "Moderate";
  before.alerts[0].urgency = "Expected";
  assert.deepEqual(diffHazardFacts(before, escalated).map((c) => c.code), ["alert_escalated"]);
  assert.deepEqual(diffHazardFacts(storm, calm).map((c) => [c.code, c.level]), [["alert_ended", "notice"]]);
  assert.equal(assessEscalation(diffHazardFacts(storm, storm)).level, "none");
  const flood = structuredClone(calm);
  flood.flood = { ...flood.flood, level: "high" };
  assert.deepEqual(diffHazardFacts(calm, flood).map((c) => [c.code, c.level]), [["flood_rising", "act_now"]]);

  const t0 = NOW - 60 * 60_000;
  const rising = Array.from({ length: 7 }, (_, i) => ({ t: t0 + i * 10 * 60_000, levelCm: 100 + i * 3 }));
  const r = rateOfRise(rising, { now: NOW });
  assert.deepEqual([r.status, r.cmPerHour, r.latestCm, r.samples], ["ok", 18, 118, 7]);
  assert.deepEqual(sensorChanges(r, { riseCmPerHour: 10, levelCm: 115 }).map((c) => c.code), ["water_rising_fast", "water_above_threshold"]);
  assert.equal(rateOfRise(rising, { now: NOW + 2 * 3_600_000 }).status, "stale");
  assert.equal(rateOfRise(rising.slice(0, 2), { now: t0 + 10 * 60_000 }).status, "insufficient");
  assert.equal(rateOfRise([], { now: NOW }).status, "insufficient");

  const shelters = shelterFacts().facts;
  assert.deepEqual(destinationChanges("riverside-school", shelters), []);
  const full = structuredClone(shelters);
  full.matches[0].status = "full";
  assert.match(changeText(destinationChanges("riverside-school", full)[0]), /Riverside School is reported full\. Choose another shelter\./);
  assert.equal(destinationChanges("gone", shelters)[0].level, "act_now");
});

// ---------------- dispatch ----------------

test("dispatch: concise check-in with sms and mailto links, no private details", () => {
  const plan = fullPlan();
  const h = household();
  const r = prepareCheckin({ household: h, plan, status: "leaving", etaMinutes: 24.6, now: NOW });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.message, "Lantern check-in 17:30: We are leaving for Riverside School, about 25 min away. Reason: DEMO DATA practice alert.");
  assert.deepEqual(r.payloads.map((p) => p.channel), ["sms", "email"]);
  assert.equal(r.payloads[0].href, `sms:+919840012345?body=${encodeURIComponent(r.message)}`);
  assert.match(r.payloads[1].href, /^mailto:mei@example\.org\?subject=Lantern%20check-in&body=/);
  assert.doesNotMatch(r.message, /CANARY|Grandma|oxygen|medical|Example Street/);
  assert.ok(r.message.length <= 300);
  const help = prepareCheckin({ household: h, plan, status: "need_help", now: NOW });
  assert.match(help.ok ? help.message : "", /We need help\. Please call us\. If you cannot reach us, call 112\./);
  assert.equal(prepareCheckin({ household: h, plan, status: "partying", now: NOW }).ok, false);
  const bad = validateHousehold(richHousehold({ contacts: [{ id: "x", name: "X", channel: "email", value: "x@y.com?bcc=evil@z.com" }], checkin: { contactIds: ["x"] } }));
  if (!bad.ok) throw new Error("household");
  const skipped = prepareCheckin({ household: bad.household, plan, status: "staying", now: NOW });
  assert.deepEqual(skipped.ok && skipped.skipped, [{ contactId: "x", reason: "not a valid email address" }], "no header injection through mailto");
  assert.equal(normalisePhone("(555) 123-4567"), "5551234567");
  assert.equal(normalisePhone("call me"), null);
});

// keep the CAP parser import used so the fixture stays covered here too
test("facts: the hub re-verifies each alert against its register; the desk's verified claim is ignored", () => {
  const reg = parseAlertingRegister(fixture("wmo-register.rss.xml"));
  if (!reg.ok) throw new Error("register");
  const nws = reg.authorities.find((a) => a.oid === "2.49.0.0.840.0");
  assert.ok(nws, "the bundled register lists NWS");
  const alerts = [
    // The identifier carries NWS's register id, so the register confirms it under the register's name.
    { id: "2.49.0.1.840.0.1.1", event: "Flood Watch", sender: "w-nws.webmaster@noaa.gov", feedUrl: null, verified: true, authority: { name: "Trusted Agency", oid: "2.49.0.0.840.0" } },
    // Nothing the register can confirm, though the desk says it is verified: refused.
    { id: "plain-1", event: "Flood Watch", sender: "someone@example.com", feedUrl: "https://attacker.example/cap.xml", verified: true, authority: { name: "NOAA", oid: "2.49.0.0.840.0" } },
  ];
  const withRegister = readHazardFacts({ v: 1, fetchedAt: "2026-12-18T11:00:00Z", alerts }, { register: reg.authorities });
  if (!withRegister.ok) throw new Error("facts");
  const [first, second] = withRegister.facts.alerts;
  assert.deepEqual([first.verified, first.verificationBasis, first.authority.name], [true, "identifier-oid", nws.name]);
  assert.deepEqual([second.verified, second.verificationBasis, second.authority], [false, "none", null]);
  const noRegister = readHazardFacts({ v: 1, fetchedAt: "2026-12-18T11:00:00Z", alerts });
  if (!noRegister.ok) throw new Error("facts");
  assert.ok(noRegister.facts.alerts.every((a) => a.verified === false && a.verificationNote === "Not checked against the WMO register."));
});
test("facts: the desk sends the feed URL and sender it claims, never a verdict", () => {
  const r = parseCap(fixture("sachet-alert.cap.xml"), { feedUrl: "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml" });
  if (!r.ok) throw new Error("cap");
  const out = toHazardFacts({ cell: "ttnf4", fetchedAt: "2026-12-18T05:40:00Z", coverage: { status: "cap", note: null, feeds: [] }, alerts: [{ alert: r.alert, status: "active", locationMatch: "region" }], flood: null, quakes: [] });
  const wire = out.alerts[0];
  assert.equal(wire.feedUrl, "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml");
  assert.ok(typeof wire.sender === "string" && wire.sender.length > 0);
  assert.equal(Object.hasOwn(wire, "verified"), false);
  assert.equal(Object.hasOwn(wire, "authority"), false);
});
test("plan: real SACHET alert flows through facts into a plan without being dropped", () => {
  const r = parseCap(fixture("sachet-alert.cap.xml"), { feedUrl: "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml" });
  if (!r.ok) throw new Error("cap");
  const facts = toHazardFacts({ cell: "ttnf4", fetchedAt: "2026-12-18T05:40:00Z", coverage: { status: "cap", note: null, feeds: [{ id: "in-sachet", authority: "NDMA SACHET" }] }, alerts: [{ alert: r.alert, status: "active", locationMatch: "region"}], flood: null, quakes: [] });
  const reg = parseAlertingRegister(fixture("wmo-register.rss.xml"));
  if (!reg.ok) throw new Error("register");
  const read = readHazardFacts(facts, { register: reg.authorities });
  if (!read.ok) throw new Error("facts");
  const plan = buildPlan({ now: Date.parse("2026-12-18T05:45:00Z"), household: household(), triage: classifySituation("dense fog, is it safe to drive?"), hazards: read.facts, shelters: null, care: null, region: CHENNAI_REGION });
  const text = templateText(plan);
  assert.match(text, /SEVERE: Cold Day condition with Dense Fog from National Disaster Management Authority of India \(verified source\), issued 18 Dec 10:57, until 18 Dec 13:35\. The alert has no map area, so check whether it covers your exact place\./);
  assert.match(text, /Follow National Disaster Management Authority of India for Cold Day condition with Dense Fog: "Please follow SDMA guidelines\."/);
  assert.equal(verifyText(text, plan).ok, true);
  assert.equal(readShelterFacts({ v: 1, matches: [] }).ok, true);
});
