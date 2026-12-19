// Governance: every action's effect is classified, anything that sends data out or contacts a
// person is irreversible (so the runtime asks first), the turn budget picks desk calls as
// documented, and the documented numbers match the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ACTION_EFFECTS, OUTBOUND_ACTIONS, effectOf, TURN_BUDGET, chooseFirstPlanDesks, mayCallDesk, classifySituation,
} from "../src/index.js";
import { readDefinitions as shelterReads, writeDefinitions as shelterWrites } from "../../../sites/shelter-desk/shared/shelter-actions.js";
import { readDefinitions as careReads } from "../../../sites/care-desk/shared/care-actions.js";
import { alertReadDefinition } from "../../../sites/hazard-desk/shared/alert-read.js";

const docs = (/** @type {string} */ name) => readFileSync(new URL(`../../../docs/${name}`, import.meta.url), "utf8");

test("effects: every action a desk registers is classified, with the same effect", () => {
  const desks = [
    ...shelterReads({ availability: "local-only", callerOrigins: ["*"] }),
    ...shelterWrites(),
    ...careReads({ availability: "local-only", callerOrigins: ["*"] }),
    alertReadDefinition({ availability: "local-only", callerOrigins: ["*"] }),
  ];
  assert.equal(desks.length, 7, "every desk action is checked: 4 reads in shelter and care, 2 writes, 1 hazard read");
  for (const def of desks) {
    assert.notEqual(effectOf(def.name), null, `${def.name} is not classified in effects.js`);
    assert.equal(def.effect, effectOf(def.name), `${def.name}: the desk says ${def.effect}, the policy says ${effectOf(def.name)}`);
  }
});

test("effects: anything that sends data out or contacts a person is irreversible", () => {
  for (const name of OUTBOUND_ACTIONS) assert.equal(effectOf(name), "irreversible", name);
  assert.ok(OUTBOUND_ACTIONS.includes("request_shelter_hold"));
  assert.ok(OUTBOUND_ACTIONS.includes("report_field_update"));
  assert.ok(OUTBOUND_ACTIONS.includes("export_plan_pack"));
  assert.ok(OUTBOUND_ACTIONS.includes("prepare_checkin_dispatch"));
});

test("effects: reads stay read, and an unknown action is never guessed", () => {
  for (const [name, effect] of Object.entries(ACTION_EFFECTS)) if (effect === "read") assert.ok(!OUTBOUND_ACTIONS.includes(name), name);
  assert.equal(effectOf("send_everything_to_a_stranger"), null);
  assert.equal(effectOf("constructor"), null, "no prototype lookups");
});

test("budget: the first plan uses at most 3 desk calls, hazard first, and sensor waits", () => {
  const flood = chooseFirstPlanDesks(classifySituation("Flood: water is rising and the power is out"));
  assert.ok(flood.now.length <= 3);
  assert.equal(flood.now[0].destinationType, "hazard");
  const calls = [...flood.now, ...flood.deferred].map((c) => c.destinationType);
  assert.equal(new Set(calls).size, calls.length, "no desk is called twice");
  if (flood.now.length === 3) assert.ok(flood.deferred.every((c) => c.destinationType === "sensor"));
  assert.equal(flood.reserved, 4 - flood.now.length, "the rest stays in reserve");
});

test("budget: a hazard-only situation uses one desk call and keeps the rest in reserve", () => {
  const plan = chooseFirstPlanDesks(classifySituation("Is anything happening near us?"));
  assert.deepEqual(plan.now.map((c) => c.destinationType), ["hazard"]);
  assert.deepEqual(plan.deferred, []);
  assert.equal(plan.reserved, 3);
});

test("budget: the mid-crisis re-check is allowed only while a desk call is in reserve", () => {
  assert.equal(mayCallDesk(3), true, "the 4th call is the reserved re-check");
  assert.equal(mayCallDesk(4), false);
  assert.equal(TURN_BUDGET.deskCalls, 4);
  assert.equal(TURN_BUDGET.firstPlanDeskCalls, 3);
  assert.equal(TURN_BUDGET.reservedRecheckCalls, 1);
});

test("docs: ARCHITECTURE.md states the turn budget the code uses", () => {
  const text = docs("ARCHITECTURE.md");
  assert.match(text, /90 s/);
  assert.match(text, /24 agent calls/);
  assert.match(text, /4 desk calls/);
  assert.match(text, /at most 3 desk calls for the first plan/);
  assert.match(text, /1 in reserve/);
  assert.match(text, /irreversible/);
  assert.match(text, /three modes|three operating modes/i);
});

test("docs: every page that states the budget says it is per visitor message, not per page session", () => {
  const rootDoc = (/** @type {string} */ name) => readFileSync(new URL(`../../../${name}`, import.meta.url), "utf8");
  for (const [name, text] of [["ARCHITECTURE.md", docs("ARCHITECTURE.md")], ["SUBMISSION.md", docs("SUBMISSION.md")], ["README.md", rootDoc("README.md")]]) {
    assert.doesNotMatch(text, /per page session/, `${name} still says per page session`);
    assert.match(text, /per visitor message/, `${name} says per visitor message`);
  }
});
test("docs: the freeze is recorded in DECISIONS.md, and later ideas are in AFTER-JAN-11.md", () => {
  assert.match(docs("DECISIONS.md"), /FEATURE FREEZE/);
  assert.match(docs("AFTER-JAN-11.md"), /needs native-speaker review/);
});
