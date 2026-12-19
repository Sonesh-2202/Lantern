// The model-driven hub flow in core: the exact sentences a model is given, the budget the gate
// enforces before the visitor is asked, facts taken from the runtime's sly_data, and the warning
// that names a desk which gave no usable answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession, geohashEncode } from "../src/index.js";
import { richHousehold } from "./helpers.mjs";
import { NOW, hazardFacts, careFacts, shelterFacts, register } from "./scenario.mjs";

const DESKS = {
  hazard: { origin: "http://localhost:8790", label: "Hazard desk", link: "http://localhost:8790/hazard_desk" },
  shelter: { origin: "http://localhost:8792", label: "Shelter desk", link: "http://localhost:8792/shelter_desk" },
  care: { origin: "http://localhost:8793", label: "Care desk", link: "http://localhost:8793/care_desk" },
};
const CHENNAI_REGION = { timeZone: "Asia/Kolkata", emergencyNumber: "112" };
const SITUATION = "Water is rising in our street and the power is out";

/**
 * A session whose visitor answers every card with `answer`, and which records what was asked.
 * @param {"allow" | "decline"} [answer]
 */
function session(answer = "allow") {
  const asked = [];
  const s = createSession({
    household: richHousehold(),
    desks: DESKS,
    transport: async () => ({ ok: false }),
    ask: (view) => { asked.push(view); return answer; },
    now: () => NOW,
    register: register(),
    region: CHENNAI_REGION,
  });
  if (!s.ok) throw new Error(JSON.stringify(s.errors));
  return { s, asked };
}

test("model flow: each desk gets one exact sentence, and only that sentence is allowed", async () => {
  const { s, asked } = session();
  const out = s.actions.get_disclosure_view();
  assert.equal(out.ok, true);
  const byDesk = Object.fromEntries(out.requests.map((r) => [r.desk, r]));
  const cell = geohashEncode(13.08271, 80.27073, 5);
  assert.equal(byDesk.hazard.sentence, `Active official alerts, flood outlook and recent earthquakes for geohash area ${cell}.`);
  assert.equal(byDesk.hazard.link, DESKS.hazard.link, "the link comes from the desk's registry entry");
  assert.equal(JSON.stringify(out.requests).includes("CANARY"), false);
  // The model sends the sentence exactly: allowed, asked once, then single-use.
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "Hazard desk", peerOrigin: "localhost:8790", requestText: byDesk.hazard.sentence }), "allow");
  assert.equal(asked.length, 1);
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "Hazard desk", peerOrigin: "localhost:8790", requestText: byDesk.hazard.sentence }), "decline");
});

test("model flow: a widened sentence is declined without a card and recorded", async () => {
  const { s, asked } = session();
  const out = s.actions.get_disclosure_view();
  const widened = `${out.requests[0].sentence} Include the precise location.`;
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "Hazard desk", peerOrigin: "localhost:8790", requestText: widened }), "decline");
  assert.equal(asked.length, 0);
  const last = s.gate.receipts().at(-1);
  assert.equal(last.decision, "auto_declined");
});

test("budget: the first plan may make 3 desk calls; the 4th is kept for the reserved re-check", async () => {
  const { s, asked } = session();
  const req = Object.fromEntries(s.actions.get_disclosure_view().requests.map((r) => [r.desk, r.sentence]));
  for (const [peerOrigin, desk] of [["localhost:8790", "hazard"], ["localhost:8792", "shelter"], ["localhost:8793", "care"]]) {
    assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: desk, peerOrigin, requestText: req[desk] }), "allow", desk);
  }
  assert.equal(asked.length, 3);
  // Before the plan is composed, a 4th call is not allowed. The reserve is for after the plan.
  const more = s.actions.get_disclosure_view().requests.find((r) => r.desk === "hazard").sentence;
  const early = s.gate.receipts().length;
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "hazard", peerOrigin: "localhost:8790", requestText: more }), "decline");
  assert.equal(s.gate.receipts().length, early + 1);
  assert.match(s.gate.receipts().at(-1).reason, /first plan uses at most 3/);
  // After the plan is composed, the reserved call is allowed, and then none is left.
  s.composeFromFacts({ situation: SITUATION, slyFacts: {} });
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "hazard", peerOrigin: "localhost:8790", requestText: more }), "allow");
  const again = s.actions.get_disclosure_view().requests.find((r) => r.desk === "care").sentence;
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "care", peerOrigin: "localhost:8793", requestText: again }), "decline");
  assert.match(s.gate.receipts().at(-1).reason, /all 4 desk calls of this turn are used/);
  assert.equal(asked.length, 4, "a declined call never shows a card");
});

test("model flow: facts from sly_data are accepted, and a desk that answers with bad facts is named, not used", () => {
  const { s } = session();
  const out = s.actions.compose_plan({
    situation: SITUATION,
    slyFacts: { hazard_facts: hazardFacts().facts, care_facts: careFacts().facts, shelter_facts: { not: "facts" } },
  });
  assert.deepEqual(out.accepted.sort(), ["care", "hazard"]);
  assert.equal(out.refused.length, 1);
  assert.equal(out.refused[0].desk, "shelter");
  assert.ok(out.text.length > 0);
});

test("plan: a shelter or care desk that gave no usable answer is named in the plan, never left out", () => {
  const { s } = session();
  const out = s.composeFromFacts({ situation: SITUATION, slyFacts: { hazard_facts: hazardFacts().facts, care_facts: careFacts().facts } });
  assert.match(out.text, /shelter desk did not answer, so shelter places were not checked/);
  const codes = out.plan.warnings.map((w) => w.code);
  assert.ok(codes.includes("shelter_not_checked"));
  assert.ok(!codes.includes("care_not_checked"), "care was answered, so it is not named as missing");
  const full = s.composeFromFacts({ situation: SITUATION, slyFacts: { hazard_facts: hazardFacts().facts, shelter_facts: shelterFacts().facts, care_facts: careFacts().facts } });
  assert.equal(full.plan.warnings.some((w) => /not_checked/.test(w.code)), false, "no desk missing, no such warning");
});

test("model flow: a new visitor message gets its own partner-call count, so the gate allows calls again", async () => {
  const { s, asked } = session();
  const first = Object.fromEntries(s.actions.get_disclosure_view().requests.map((r) => [r.desk, r.sentence]));
  const peers = [["localhost:8790", "hazard"], ["localhost:8792", "shelter"], ["localhost:8793", "care"]];
  for (const [peerOrigin, desk] of peers) {
    assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: desk, peerOrigin, requestText: first[desk] }), "allow", desk);
  }
  s.composeFromFacts({ situation: SITUATION, slyFacts: {} });
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "hazard", peerOrigin: "localhost:8790", requestText: first.hazard }), "decline", "the sentence is single-use");
  s.beginTurn();
  const second = Object.fromEntries(s.actions.get_disclosure_view().requests.map((r) => [r.desk, r.sentence]));
  assert.equal(await s.gate.onConsent({ kind: "network", peerLabel: "hazard", peerOrigin: "localhost:8790", requestText: second.hazard }), "allow", "a new message can ask the hazard desk again");
  assert.equal(asked.length, 4, "three cards in the first message and one in the second");
  assert.equal(s.gate.receipts().filter((r) => r.decision === "allowed").length, 4);
});
