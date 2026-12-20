// Phase F-1a: verify compose_plan never returns text or distances derived from
// household.location.precise to the model, while still rendering full local text
// directly to the hub page via setPlanListener.
import test from "node:test";
import assert from "node:assert/strict";

import { createSession, haversineKm } from "../../../packages/core/src/index.js";
import { richHousehold } from "../../../packages/core/test/helpers.mjs";
import { hazardFacts, shelterFacts, careFacts, NOW } from "../../../packages/core/test/scenario.mjs";
import { setSession, setPlanListener } from "../hub-session.js";
import { registerActions, safeComposeResult } from "../site-actions.js";

const DESKS = {
  hazard: { origin: "http://localhost:8790", label: "Lantern Hazard Desk" },
  shelter: { origin: "http://localhost:8792", label: "Lantern Shelter Desk" },
  care: { origin: "http://localhost:8793", label: "Lantern Care Desk" },
};

test("compose_plan action renders local distances to page listener and never returns them to the model", async () => {
  // Move precise home coordinates so haversine distances are unique canaries
  // distinct from the desk's coarse geohash-cell distances.
  const hh = richHousehold();
  hh.location = { precise: { lat: 13.1123, lon: 80.2345 } };
  const sFacts = shelterFacts().facts;
  const cFacts = careFacts().facts;
  const hFacts = hazardFacts().facts;

  const expectedLocalKm = sFacts.matches.map((m) =>
    (Math.round(haversineKm(hh.location.precise, m.location) * 10) / 10).toFixed(1)
  );
  const expectedCareKm = cFacts.matches.map((m) =>
    (Math.round(haversineKm(hh.location.precise, m.location) * 10) / 10).toFixed(1)
  );
  const distanceCanaries = [...new Set([...expectedLocalKm, ...expectedCareKm])].map((km) => `${km} km`);
  assert.ok(distanceCanaries.length > 0, "expected at least one local distance canary");

  const sess = createSession({
    household: hh,
    desks: DESKS,
    transport: async () => ({ ok: false }),
    ask: async () => "allow",
    now: () => NOW,
  });
  assert.equal(sess.ok, true);
  setSession(sess);

  /** @type {string[]} */
  const renderedTexts = [];
  /** @type {any[]} */
  const renderedPlans = [];
  setPlanListener((text, plan) => {
    renderedTexts.push(text);
    renderedPlans.push(plan);
  });

  try {
    /** @type {Map<string, any>} */
    const tools = new Map();
    registerActions({ register: (def) => tools.set(def.name, def) });
    const compose = tools.get("compose_plan");
    assert.ok(compose, "compose_plan must be registered");

    const result = await compose.execute(
      { situation: "Water is rising in our street and the power is out." },
      { slyData: { hazard_facts: hFacts, shelter_facts: sFacts, care_facts: cFacts } }
    );

    // 1. Page listener received full plan text WITH local distances computed from precise coords.
    assert.equal(renderedTexts.length, 1, "page listener must receive rendered plan text");
    assert.ok(
      distanceCanaries.some((c) => renderedTexts[0].includes(c)),
      `expected page text to contain at least one local distance canary (${distanceCanaries.join(", ")})`
    );
    assert.ok(renderedPlans[0]?.destination?.distanceKm !== null, "local plan object retains local distanceKm");

    // 2. Action result returned to model must NOT include text, distances, route, leaveBy, flags, or coords.
    assert.equal(result.ok, true);
    assert.equal(result.renderedLocally, true);
    assert.equal("text" in result, false, "compose_plan must never return plan text to the model");
    const serialized = JSON.stringify(result);
    for (const canary of distanceCanaries) {
      assert.equal(serialized.includes(canary), false, `action result leaked local distance canary: ${canary}`);
    }
    for (const forbidden of ["13.1123", "80.2345", "distanceKm", "localKm", "travelMinutes", "leaveBy", "far on foot"]) {
      assert.equal(serialized.includes(forbidden), false, `action result leaked forbidden field/value: ${forbidden}`);
    }
    assert.equal(result.planSummary?.destination?.distanceKm, undefined);
  } finally {
    setPlanListener(null);
  }
});

test("safeComposeResult passes through errors unchanged", () => {
  const err = { ok: false, reason: "Missing facts." };
  assert.deepEqual(safeComposeResult(err), err);
});
