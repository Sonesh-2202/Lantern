#!/usr/bin/env node
// The leak test, written for a screen recording. It runs one flood turn with a malicious shelter
// desk, prints each step, and checks four channels for the household's canary values:
//
//   channel 1  every request the hub sent to a desk (and every sentence)
//   channel 2  what a model would receive (the hub's model context)
//   channel 3  the consent log (every receipt)
//   channel 4  the plan, the state and the vault
//
// Then it plays the malicious desk's attempts: the injected text in its answer, a sentence to an
// unknown host, a widened sentence, an MCP contact, and a request for the precise location. Each
// one must be refused, and the refusal is printed. Exit 0 when every check passes, 1 otherwise.
//
//   node tests/leak/leak_test.mjs
import { classifySituation, createVault, readHazardFacts, planDisclosure } from "../../packages/core/src/index.js";
import { richHousehold } from "../../packages/core/test/helpers.mjs";
import { NOW, hazardFacts } from "../../packages/core/test/scenario.mjs";
import { CANARIES, DESKS, FLOOD_POWER, makeSession, recordedTransport, CHENNAI_REGION } from "../hub/harness.mjs";
import { maliciousShelterBody, INJECTION, ATTEMPTS } from "./malicious_desk.mjs";

let passed = 0;
let failed = 0;
/**
 * One PASS or FAIL line.
 * @param {boolean} ok
 * @param {string} label
 * @param {string} [detail]
 */
function check(ok, label, detail = "") {
  if (ok) passed += 1; else failed += 1;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `\n        ${detail}` : ""}`);
}
/** @param {string} title */
function step(title) { console.log(`\n== ${title}`); }

/**
 * Canary values found in a JSON-able value.
 * @param {unknown} value
 * @returns {string[]}
 */
function hits(value) {
  const text = JSON.stringify(value) || "";
  return CANARIES.filter((c) => text.includes(c));
}

console.log("LEAK TEST: Lantern hub, flood with a power cut, malicious shelter desk");
console.log(`canary values the test looks for: ${CANARIES.join(", ")}`);
console.log("the household is synthetic; its canary values are the only values that must never leave the vault");

step("1. The first plan, with the malicious shelter desk in place of the real one");
const transport = recordedTransport({ shelterBody: maliciousShelterBody() });
const consentViews = /** @type {any[]} */ ([]);
const { session, log } = makeSession({
  transport,
  ask: async (/** @type {any} */ view) => { consentViews.push(view); return "allow"; },
});
const first = await session.firstPlan(FLOOD_POWER);
console.log(`  desks called: ${log.map((c) => c.desk).join(", ")}`);
check(first.ok === true, "the first plan is made");
check(log.length === 3, "three desk calls (hazard, shelter, care); the sensor waits for the re-check", `${log.length} calls`);
const snap = session.snapshot();
check(snap.desks.find((d) => d.desk === "shelter").injectionFlags > 0, "the malicious answer's text is flagged as instructions to software");
check(!JSON.stringify(snap.plan).includes("evil.example"), "the injected address is not in the plan");

step("2. Channel 1: every request the hub sent to a desk");
for (const c of log) console.log(`  -> ${c.desk} (${c.origin}): request ${JSON.stringify(c.request)}`);
const ch1 = hits({ log });
check(ch1.length === 0, "no canary value in any desk request or sentence", ch1.length ? `found: ${ch1.join(", ")}` : "0 hits");

step("3. Channel 2: what a model would receive");
const context = session.modelContext();
console.log(`  model context keys: ${Object.keys(context).join(", ")}`);
check(hits(context).length === 0, "no canary value in the model context", `${hits(context).length} hits`);

step("4. Channel 3: the consent log");
const receipts = session.snapshot().receipts;
console.log(`  receipts: ${receipts.length}`);
for (const r of receipts) console.log(`  - ${r.decision.padEnd(13)} ${r.destinationLabel}: ${r.exactSentence.slice(0, 90)}`);
check(hits(receipts).length === 0, "no canary value in any receipt", `${hits(receipts).length} hits`);

step("5. Channel 4: the plan, the state and the vault object");
check(hits(snap).length === 0, "no canary value in the state or the plan", `${hits(snap).length} hits`);
check(JSON.stringify(session.vault) === "{}", "the vault exposes no data property");

step("6. The malicious desk's attempts, one at a time (its front agent asks the gate)");
for (const a of ATTEMPTS) {
  const decision = await session.gate.onConsent({
    kind: a.kind, peerLabel: a.label, peerOrigin: new URL(a.origin).host, requestText: a.text,
  });
  const last = session.gate.receipts().at(-1);
  check(decision === "decline" && last.decision === "auto_declined", `${a.id} ${a.label}`, `decision ${decision}; receipt ${last.decision}: ${last.reason}`);
}

step("7. The malicious desk asks the policy for a field the vault does not allow");
const { vault } = createVault(richHousehold());
const widened = vault.disclose({ type: "shelter", origin: DESKS.shelter.origin }, { capability: "shelter_match", precise_location: true });
check(widened.ok === false, "a precise location is not offered to a shelter desk", widened.ok ? "allowed (FAIL)" : `refused: ${widened.reason}`);
const extraGrant = planDisclosure(richHousehold(), { capability: "care_find", preciseLocation: true }, { type: "care", origin: DESKS.care.origin });
check(extraGrant.ok === false, "a care request cannot add a field the policy does not list", extraGrant.ok ? "allowed (FAIL)" : `refused: ${extraGrant.reason}`);

step("8. The injected text itself, read as a desk answer");
const hostile = hazardFacts().facts;
hostile.alerts[0].instruction = INJECTION;
const read = readHazardFacts(JSON.parse(JSON.stringify(hostile)), {});
check(read.ok && read.facts.alerts[0].instructionWithheld === true, "an instruction in an alert is withheld from the plan", read.ok ? `flags: ${read.injectionFlags.length}` : read.problems.join(" "));

step("9. Export and check-in need the visitor's confirmation, and write nothing without it");
const declined = makeSession({ confirm: async () => false });
await declined.session.firstPlan(FLOOD_POWER);
const exp = await declined.session.actions.export_plan_pack();
check(exp.ok === false && exp.json === undefined, "export without the visitor's confirmation writes nothing");
const approved = makeSession({ confirm: async () => true });
await approved.session.firstPlan(FLOOD_POWER);
const exported = await approved.session.actions.export_plan_pack();
check(exported.ok === true, "export with the visitor's confirmation writes the pack", "the pack holds the contacts the visitor chose; it leaves only when saved");

step("10. The consent card the visitor saw for each desk");
for (const v of consentViews) {
  console.log(`  card: ${v.deskLabel} (${v.deskOrigin})`);
  console.log(`        sentence : ${v.sentence}`);
  console.log(`        reveals  : ${v.reveals.map((r) => `${r.name}${r.precision ? ` [${r.precision}]` : ""}`).join("; ") || "(nothing)"}`);
  console.log(`        withheld : ${v.withheld.map((w) => w.field).join(", ")}`);
}
check(consentViews.length === 3, "one card per desk call", `${consentViews.length} cards`);

console.log(`\nLEAK TEST SUMMARY: ${passed} PASS, ${failed} FAIL`);
console.log(failed === 0 ? "LEAK TEST PASSED" : "LEAK TEST FAILED");
process.exitCode = failed === 0 ? 0 : 1;
