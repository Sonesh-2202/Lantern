// DRILL mode: fixtures only, a visible DRILL marker, never mixed with live alerts, and
// refused unless drill mode is on.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DRILL_LABEL, DRILL_SCENARIOS, drillFacts, drillSituation, readHazardFacts, classifySituation,
  buildPlan, templateText, verifyText, validateHousehold, planPackFiles, geohashEncode,
} from "../src/index.js";
import { richHousehold } from "./helpers.mjs";
import { NOW, hazardFacts, shelterFacts, careFacts } from "./scenario.mjs";

const CELL = geohashEncode(13.08271, 80.27073, 5);
const CHENNAI_REGION = { timeZone: "Asia/Kolkata", emergencyNumber: "112" };
const household = () => { const v = validateHousehold(richHousehold()); if (!v.ok) throw new Error("household"); return v.household; };

test("drill: two scenarios, cyclone and flood, each with the DRILL marker on the facts and on every alert", () => {
  assert.deepEqual([...DRILL_SCENARIOS], ["cyclone", "flood"]);
  for (const scenario of DRILL_SCENARIOS) {
    const f = drillFacts({ scenario, cell: CELL, now: NOW });
    assert.equal(f.drill.label, DRILL_LABEL);
    assert.equal(f.drill.scenario, scenario);
    assert.ok(f.alerts.length >= 1);
    for (const a of f.alerts) {
      assert.equal(a.drill, true);
      assert.equal(a.demo, false, "drill is not demo");
      assert.match(a.event, /^DRILL: /);
      assert.equal(a.feedUrl, null, "no feed was read");
      assert.equal(a.locationMatch, "region", "no area is claimed");
    }
    assert.match(f.coverage.note, /DRILL fixture/);
  }
  assert.equal(drillFacts({ scenario: "flood", cell: CELL, now: NOW }).flood.label, "DRILL fixture, not a river measurement");
  assert.equal(drillFacts({ scenario: "cyclone", cell: CELL, now: NOW }).flood, null);
  assert.throws(() => drillFacts({ scenario: "tsunami", cell: CELL, now: NOW }), /unknown drill scenario/);
  assert.match(drillSituation("cyclone"), /cyclone/i);
});

test("drill: the reader refuses drill facts unless drill mode is allowed", () => {
  const f = drillFacts({ scenario: "cyclone", cell: CELL, now: NOW });
  const refused = readHazardFacts(f);
  assert.equal(refused.ok, false);
  assert.match(refused.problems[0], /drill data refused: drill mode is off/);
  const allowed = readHazardFacts(JSON.parse(JSON.stringify(f)), { allowDrill: true });
  assert.equal(allowed.ok, true);
  if (!allowed.ok) return;
  assert.equal(allowed.facts.drill.label, DRILL_LABEL);
  assert.equal(allowed.facts.alerts[0].drill, true);
  assert.equal(allowed.facts.alerts[0].verified, false, "drill is never verified against the register");
});

test("drill: a drill alert with no facts-level marker is refused, so drill cannot hide in live data", () => {
  const live = hazardFacts({ demo: false }).facts;
  const forged = { v: 1, fetchedAt: live.fetchedAt, coverage: live.coverage, alerts: [{ id: "x-1", event: "Flood Warning", severity: "Severe", drill: true, sender: "lantern-drill" }], flood: null, quakes: [], errors: [] };
  const r = readHazardFacts(forged, { allowDrill: true });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /drill alert without the DRILL marker/);
  const marked = { ...forged, drill: { label: "DRILL", scenario: "flood" } };
  const ok = readHazardFacts(marked, { allowDrill: true });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.ok(ok.facts.alerts.every((a) => a.drill === true), "a marked object is drill data throughout");
});

test("drill: a plan refuses drill facts unless drillMode is set, and marks every drill plan", () => {
  const facts = readHazardFacts(drillFacts({ scenario: "cyclone", cell: CELL, now: NOW }), { allowDrill: true });
  if (!facts.ok) throw new Error("drill facts");
  const triage = classifySituation(drillSituation("cyclone"), { powerDependent: 1 });
  assert.throws(() => buildPlan({ now: NOW, household: household(), triage, hazards: facts.facts, shelters: null, care: null, region: CHENNAI_REGION }), /drill data refused/);
  const plan = buildPlan({ now: NOW, household: household(), triage, hazards: facts.facts, shelters: null, care: null, region: CHENNAI_REGION, drillMode: true });
  assert.deepEqual(plan.drill, { label: "DRILL", scenario: "cyclone" });
  assert.equal(plan.includesDrillData, true);
  assert.equal(plan.includesDemoData, false, "drill is not counted as demo");
  assert.equal(plan.sources.find((s) => s.id.startsWith("alert:")).kind, "drill");
  const text = templateText(plan);
  assert.match(text, /^Lantern plan, .*\nDRILL: practice only, not a real emergency\./m);
  assert.match(text, /DRILL DATA is included below/);
  assert.match(text, /\(DRILL DATA\)/);
  assert.equal(verifyText(text, plan).ok, true);
});

test("drill: the complete plan flow runs on a drill scenario with no live alert", () => {
  for (const scenario of DRILL_SCENARIOS) {
    const facts = readHazardFacts(drillFacts({ scenario, cell: CELL, now: NOW }), { allowDrill: true });
    if (!facts.ok) throw new Error("drill facts");
    const triage = classifySituation(drillSituation(scenario), { powerDependent: 1 });
    const plan = buildPlan({
      now: NOW, household: household(), triage, hazards: facts.facts,
      shelters: shelterFacts().facts, care: careFacts().facts, region: CHENNAI_REGION, drillMode: true,
    });
    assert.equal(plan.warnings[0].code, "act_now", `${scenario}: an active severe alert comes first`);
    assert.ok(plan.destination, `${scenario}: a shelter is chosen`);
    assert.equal(plan.drill.scenario, scenario);
    assert.equal(verifyText(templateText(plan), plan).ok, true, scenario);
  }
});

test("drill: drill data cannot appear in a plan, a pack or its text when drill is absent", () => {
  const plan = buildPlan({
    now: NOW, household: household(), triage: classifySituation("Water is rising in our street", { powerDependent: 1 }),
    hazards: hazardFacts().facts, shelters: shelterFacts().facts, care: careFacts().facts, region: CHENNAI_REGION,
  });
  assert.equal(plan.drill, null);
  assert.equal(plan.includesDrillData, false);
  assert.doesNotMatch(JSON.stringify(plan), /DRILL/);
  assert.doesNotMatch(templateText(plan), /DRILL/);
  for (const lang of ["de", "es", "ta", "hi"]) {
    assert.doesNotMatch(templateText(plan, lang), /DRILL/, lang);
  }
  const files = planPackFiles({ plan, household: household() });
  assert.doesNotMatch(files.html, /DRILL/);
  assert.doesNotMatch(files.json, /DRILL/);
});

test("drill: a drill pack carries the DRILL marker in the data and on the page", () => {
  const facts = readHazardFacts(drillFacts({ scenario: "flood", cell: CELL, now: NOW }), { allowDrill: true });
  if (!facts.ok) throw new Error("drill facts");
  const plan = buildPlan({
    now: NOW, household: household(), triage: classifySituation(drillSituation("flood")),
    hazards: facts.facts, shelters: null, care: null, region: CHENNAI_REGION, drillMode: true,
  });
  const files = planPackFiles({ plan, household: household() });
  assert.deepEqual(files.contract.drill, { label: DRILL_LABEL, scenario: "flood" });
  assert.match(files.html, /class="banner drill"/);
  assert.match(files.json, /"label": "DRILL"/);
});
