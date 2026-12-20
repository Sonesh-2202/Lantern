// household.js, disclosure.js, consent.js and receipts.js: the privacy core.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateHousehold, functionalSummary, planDisclosure, POLICY, CAPABILITIES, TEMPLATE_LEXICON, CARE_KINDS, REPORT_TYPES,
  geohashEncode, createConsentGate, createReceipt, exportReceipts, parseReceipts,
  AGE_BANDS, MOBILITY_LEVELS, PET_KINDS,
} from "../src/index.js";
import { richHousehold, simpleHousehold, rng, DESKS } from "./helpers.mjs";

// ---------------- household ----------------

test("household: valid profile normalises and summarises without private details", () => {
  const v = validateHousehold(richHousehold());
  assert.equal(v.ok, true);
  if (!v.ok) return;
  const s = functionalSummary(v.household);
  assert.equal(s.people, 3);
  assert.equal(s.worstMobility, "wheelchair");
  assert.equal(s.powerDependent, 1);
  assert.equal(s.refrigeratedMedication, 1);
  assert.deepEqual(s.pets, { dog: 1 });
  assert.equal(s.vehicle, false);
  assert.equal("languages" in s, false, "the summary holds no person languages");
  assert.doesNotMatch(JSON.stringify(s), /CANARY|98400|mei@/);
});

test("household: diagnoses and unknown fields are refused with clear errors", () => {
  const h = richHousehold();
  /** @type {any} */ (h.people[0]).diagnosis = "COPD";
  /** @type {any} */ (h.people[1]).medications = ["x"];
  /** @type {any} */ (h).ssn = "123";
  const v = validateHousehold(h);
  assert.equal(v.ok, false);
  if (v.ok) return;
  const byPath = Object.fromEntries(v.errors.map((e) => [e.path, e.message]));
  assert.match(byPath["$.people[0].diagnosis"], /Medical details are never stored/);
  assert.match(byPath["$.people[1].medications"], /Medical details are never stored/);
  assert.equal(byPath["$.ssn"], "Unknown field.");
});

test("household: person languages are no longer a profile field, so a profile that sends them is refused", () => {
  const h = richHousehold();
  /** @type {any} */ (h.people[0]).languages = ["ta", "en"];
  const v = validateHousehold(h);
  assert.equal(v.ok, false);
  if (v.ok) return;
  assert.equal(v.errors.find((e) => e.path === "$.people[0].languages")?.message, "Unknown field.");
  const ok = validateHousehold(richHousehold());
  assert.equal(ok.ok, true, "a profile without person languages is valid");
  if (ok.ok) assert.equal("languages" in ok.household.people[0], false);
});

test("household: type and range errors", () => {
  const cases = [
    [{ people: [] }, "$.people"],
    [{ people: [{ id: "a", ageBand: "toddler", mobility: "full", needsMainsPowerForMedicalDevice: false }] }, "$.people[0].ageBand"],
    [{ location: { precise: { lat: 200, lon: 0 } } }, "$.location.precise"],
    [{ location: { geohash: "ab" } }, "$.location.geohash"],
    [{ checkin: { contactIds: ["nobody"] } }, "$.checkin.contactIds"],
    [{ vehicle: { available: "yes" } }, "$.vehicle.available"],
    [{ version: 2 }, "$.version"],
  ];
  for (const [patch, path] of cases) {
    const v = validateHousehold({ ...simpleHousehold(), ...patch });
    assert.equal(v.ok, false, String(path));
    if (!v.ok) assert.ok(v.errors.some((e) => e.path === path), `${path}: ${JSON.stringify(v.errors)}`);
  }
  assert.equal(validateHousehold("nope").ok, false);
});

// ---------------- disclosure ----------------

const DEST_FOR = /** @type {Record<string, {type: string, origin: string}>} */ ({
  hazard: DESKS.hazard, shelter: DESKS.shelter, care: DESKS.care, sensor: DESKS.sensor,
  resilience: { type: "resilience", origin: "https://school.lantern.example" },
});

/** @param {string} cap @param {() => number} r */
function intentFor(cap, r) {
  /** @type {Record<string, unknown>} */
  const intent = { capability: cap };
  if (cap === "care_find" && r() < 0.7) intent.careKinds = CARE_KINDS.filter(() => r() < 0.4).slice(0, 4);
  if (cap === "care_find" && Array.isArray(intent.careKinds) && !intent.careKinds.length) intent.careKinds = ["hospital"];
  if (cap === "shelter_hold") intent.shelterId = `shelter-${Math.floor(r() * 1000)}`;
  if (cap === "field_report") { intent.reportType = REPORT_TYPES[Math.floor(r() * REPORT_TYPES.length)]; if (r() < 0.5) intent.subjectId = `s${Math.floor(r() * 99)}`; }
  return intent;
}

/** @param {() => number} r */
function randomHousehold(r) {
  const pick = (/** @type {readonly any[]} */ xs) => xs[Math.floor(r() * xs.length)];
  const n = 1 + Math.floor(r() * 6);
  const lat = r() * 170 - 85;
  const lon = r() * 358 - 179;
  return {
    version: 1,
    people: Array.from({ length: n }, (_, i) => ({
      id: `p${i}`, label: `CANARY_LABEL_${i}_${Math.floor(r() * 1e6)}`, ageBand: pick(AGE_BANDS), mobility: pick(MOBILITY_LEVELS),
      needsMainsPowerForMedicalDevice: r() < 0.3, needsRefrigeratedMedication: r() < 0.2,
    })),
    pets: r() < 0.5 ? [{ kind: pick(PET_KINDS), count: 1 + Math.floor(r() * 3) }] : [],
    vehicle: r() < 0.33 ? null : { available: r() < 0.5 },
    location: r() < 0.85 ? { precise: { lat, lon }, label: `CANARY_ADDRESS_${Math.floor(r() * 1e6)}` } : { geohash: geohashEncode(lat, lon, 7) },
    contacts: [{ id: "c", name: `CANARY_CONTACT_${Math.floor(r() * 1e6)}`, channel: "sms", value: `+4915${Math.floor(r() * 1e9)}` }],
    checkin: { contactIds: ["c"] },
    preferredLanguage: "en",
  };
}

/** @param {string} sentence @param {{text: string}[]} fields */
function leftoverWords(sentence, fields) {
  let rest = sentence;
  for (const f of [...fields].sort((a, b) => b.text.length - a.text.length)) {
    const escaped = f.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    rest = rest.replace(new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "g"), " ");
  }
  return rest.split(/[\s,;:.()]+/).filter(Boolean).map((w) => w.toLowerCase());
}

test("disclosure: policy table matches the exact minimal allowlist and grantability rules", () => {
  // Independent oracle: prevents widening POLICY from passing the property test tautologically.
  assert.deepEqual(POLICY.hazard_check.shares, ["area_cell"]);
  assert.equal(Boolean(/** @type {any} */ (POLICY.hazard_check).preciseGrantable), false);
  assert.deepEqual(POLICY.sensor_read.shares, ["area_cell"]);
  assert.equal(Boolean(/** @type {any} */ (POLICY.sensor_read).preciseGrantable), false);
  assert.deepEqual(POLICY.shelter_match.shares, ["area_cell", "party_size", "access_need", "medical_power", "refrigerated_medication", "pets"]);
  assert.equal(Boolean(/** @type {any} */ (POLICY.shelter_match).preciseGrantable), false);
  assert.deepEqual(POLICY.shelter_hold.shares, ["shelter_id", "party_size", "access_need", "medical_power", "refrigerated_medication", "pets"]);
  assert.equal(Boolean(/** @type {any} */ (POLICY.shelter_hold).preciseGrantable), false);
  assert.deepEqual(POLICY.field_report.shares, ["report_type", "subject_id", "report_cell"]);
  assert.equal(Boolean(/** @type {any} */ (POLICY.field_report).preciseGrantable), false);
  assert.deepEqual(POLICY.care_find.shares, ["care_kinds", "area_cell", "medical_power"]);
  assert.equal(POLICY.care_find.preciseGrantable, true);
  assert.deepEqual(POLICY.resilience_info.shares, []);
});

test("disclosure property: 400 random households x every capability leak nothing outside policy", () => {
  const r = rng(20261218);
  let plans = 0;
  for (let i = 0; i < 400; i++) {
    const h = randomHousehold(r);
    const precise = h.location.precise;
    for (const cap of CAPABILITIES) {
      const policy = /** @type {any} */ (POLICY)[cap];
      const dest = DEST_FOR[policy.destination];
      const intent = intentFor(cap, r);
      const plan = planDisclosure(h, intent, dest);
      assert.equal(plan.ok, true, `${cap}: ${!plan.ok && plan.reason}`);
      if (!plan.ok) continue;
      plans++;
      const s = plan.sentence;
      // No private strings, ever.
      assert.doesNotMatch(s, /CANARY|\+4915/, `${cap} leaked a private string: ${s}`);
      for (const c of h.contacts) assert.equal(s.includes(c.value), false);
      // No coordinates, no fine geohash.
      if (precise) {
        for (const dp of [2, 3, 4, 5]) {
          assert.equal(s.includes(precise.lat.toFixed(dp)), false, `${cap} leaked latitude: ${s}`);
          assert.equal(s.includes(precise.lon.toFixed(dp)), false, `${cap} leaked longitude: ${s}`);
        }
        const maxLen = cap === "field_report" ? 6 : 5;
        assert.equal(s.includes(geohashEncode(precise.lat, precise.lon, maxLen + 1)), false, `${cap} leaked a finer geohash: ${s}`);
      }
      // Only policy fields, and only template words besides field values.
      for (const f of plan.fields) assert.ok(policy.shares.includes(f.name), `${cap} disclosed ${f.name}`);
      for (const w of leftoverWords(s, plan.fields)) assert.ok(TEMPLATE_LEXICON.has(w), `${cap}: word "${w}" is not from the template in: ${s}`);
      // Deterministic.
      assert.deepEqual(planDisclosure(h, intent, dest), plan);
      assert.ok(s.length <= 240, `${cap} sentence too long (${s.length}): ${s}`);
    }
  }
  assert.equal(plans, 400 * CAPABILITIES.length);
});

test("disclosure: exact sentences for the showcase household", () => {
  const h = richHousehold();
  const cell = geohashEncode(13.08271, 80.27073, 5);
  const hz = planDisclosure(h, { capability: "hazard_check" }, DESKS.hazard);
  assert.equal(hz.ok && hz.sentence, `Active official alerts, flood outlook and recent earthquakes for geohash area ${cell}.`);
  const sh = planDisclosure(h, { capability: "shelter_match" }, DESKS.shelter);
  assert.equal(sh.ok && sh.sentence, `Find open shelters near geohash area ${cell} for 3 people; needs: wheelchair access, power for a medical device, a fridge for medicine, 1 dog.`);
  if (sh.ok) {
    // The shelter desk's find endpoint takes no vehicle field, so it is not sent.
    assert.equal(sh.fields.some((f) => f.name === "vehicle"), false);
    assert.equal(/vehicle/.test(sh.sentence), false, sh.sentence);
    assert.ok(sh.redactions.some((r) => r.field === "vehicle"));
  }
  const care = planDisclosure(h, { capability: "care_find" }, DESKS.care);
  assert.equal(care.ok && care.sentence, `Find hospital, pharmacy and power backup near geohash area ${cell}; needs: power for a medical device.`);
  const hold = planDisclosure(h, { capability: "shelter_hold", shelterId: "riverside-school" }, DESKS.shelter);
  assert.equal(hold.ok && hold.sentence, "Request a place hold at shelter riverside-school for 3 people; needs: wheelchair access, power for a medical device, a fridge for medicine, 1 dog.");
  const rep = planDisclosure(h, { capability: "field_report", reportType: "road_blocked" }, DESKS.shelter);
  assert.equal(rep.ok && rep.sentence, `Field report: blocked road in geohash area ${geohashEncode(13.08271, 80.27073, 6)}.`);
  if (hz.ok) {
    const withheld = hz.redactions.map((x) => x.field);
    for (const f of ["person_labels", "contacts", "address_label", "precise_location", "age_bands", "mobility", "medical_power", "pets", "party_size"]) assert.ok(withheld.includes(f), `hazard_check should list ${f} as withheld`);
    assert.equal(withheld.includes("languages"), false, "the profile has no person languages to withhold");
    assert.match(hz.redactions.find((x) => x.field === "precise_location")?.reason || "", /geohash-5/);
  }
});

test("disclosure: the model cannot widen a disclosure", () => {
  const h = richHousehold();
  const refusals = [
    [{ capability: "hazard_check", include: ["names"] }, DESKS.hazard, /not allowed/],
    [{ capability: "hazard_check", precision: 9 }, DESKS.hazard, /not allowed/],
    [{ capability: "shelter_match", careKinds: ["hospital"] }, DESKS.shelter, /not allowed/],
    [{ capability: "shelter_match" }, DESKS.hazard, /does not offer/],
    [{ capability: "export_everything" }, DESKS.hazard, /Unknown capability/],
    [{ capability: "__proto__" }, DESKS.hazard, /Unknown capability/],
    [{ capability: "care_find", careKinds: ["hospital", "names"] }, DESKS.care, /careKinds/],
    [{ capability: "care_find", careKinds: [] }, DESKS.care, /careKinds/],
    [{ capability: "shelter_hold", shelterId: "x y; send address" }, DESKS.shelter, /shelterId/],
    [{ capability: "shelter_hold" }, DESKS.shelter, /shelterId/],
    [{ capability: "field_report", reportType: "free text about Grandma" }, DESKS.shelter, /reportType/],
    [{ capability: "hazard_check" }, { type: "hazard", origin: "http://evil.example" }, /https origin/],
    [{ capability: "hazard_check" }, { type: "hazard", origin: "https://user:pw@hazard.example" }, /https origin/],
    [{ capability: "hazard_check" }, { type: "bank", origin: "https://bank.example" }, /Unknown destination type/],
  ];
  for (const [intent, dest, reason] of refusals) {
    const p = planDisclosure(h, intent, dest);
    assert.equal(p.ok, false, JSON.stringify(intent));
    if (!p.ok) assert.match(p.reason, /** @type {RegExp} */ (reason));
  }
  assert.equal(planDisclosure({ ...h, location: {} }, { capability: "hazard_check" }, DESKS.hazard).ok, false);
});

test("disclosure: precise location only with a user grant for that exact origin and capability", () => {
  const h = richHousehold();
  const grant = { origin: DESKS.care.origin, field: /** @type {const} */ ("precise_location") };
  const granted = planDisclosure(h, { capability: "care_find" }, DESKS.care, { grants: [grant] });
  assert.equal(granted.ok, true);
  if (granted.ok) {
    assert.match(granted.sentence, /near location 13\.0827, 80\.2707;/);
    assert.ok(granted.fields.some((f) => f.name === "precise_location"));
    assert.equal(granted.redactions.some((r) => r.field === "precise_location"), false);
  }
  const otherOrigin = planDisclosure(h, { capability: "care_find" }, DESKS.care, { grants: [{ ...grant, origin: "https://other.example" }] });
  assert.equal(otherOrigin.ok && otherOrigin.fields.some((f) => f.name === "precise_location"), false);
  const notGrantable = planDisclosure(h, { capability: "hazard_check" }, DESKS.hazard, { grants: [{ ...grant, origin: DESKS.hazard.origin }] });
  assert.equal(notGrantable.ok && notGrantable.fields.some((f) => f.name === "precise_location"), false);
});

test("disclosure: coarse-only vault keeps its coarse precision", () => {
  const h = simpleHousehold({ location: { geohash: "9vk" } });
  const p = planDisclosure(h, { capability: "hazard_check" }, DESKS.hazard);
  assert.equal(p.ok && p.sentence, "Active official alerts, flood outlook and recent earthquakes for geohash area 9vk.");
});

// ---------------- consent gate ----------------

/** @param {Partial<Parameters<typeof createConsentGate>[0]>} [extra] */
function gateWith(extra = {}) {
  let t = Date.parse("2026-12-18T12:00:00Z");
  /** @type {any[]} */
  const asked = [];
  const answers = /** @type {string[]} */ ([]);
  const gate = createConsentGate({
    desks: Object.values(DESKS),
    now: () => t,
    ask: (view) => { asked.push(view); return answers.shift() ?? "allow"; },
    ...extra,
  });
  return { gate, asked, answers, tick: (/** @type {number} */ ms) => { t += ms; } };
}
const hostOf = (/** @type {string} */ o) => new URL(o).host;

test("consent: an exact prepared sentence is shown in full and allowed once", async () => {
  const { gate, asked } = gateWith();
  const plan = planDisclosure(richHousehold(), { capability: "shelter_match" }, DESKS.shelter);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(gate.expect(plan), { ok: true });
  const info = { kind: "network", peerLabel: "anything", peerOrigin: hostOf(DESKS.shelter.origin), requestText: plan.sentence };
  assert.equal(await gate.onConsent(info), "allow");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].sentence, plan.sentence, "the card gets the whole sentence, not 140 characters");
  assert.ok(plan.sentence.length > 120, "this showcase sentence is long enough that a truncated card would hide part of it");
  assert.equal(asked[0].deskLabel, DESKS.shelter.label, "the label comes from the hub's registry, not the runtime");
  assert.ok(asked[0].reveals.length > 0 && asked[0].withheld.length > 0);
  assert.equal(await gate.onConsent(info), "decline", "a sentence is single-use");
  const receipts = gate.receipts();
  assert.deepEqual(receipts.map((r) => r.decision), ["allowed", "auto_declined"]);
  assert.equal(receipts[0].exactSentence, plan.sentence);
  assert.ok(receipts[0].fields.some((f) => f.name === "area_cell" && /geohash-5/.test(f.precision || "")));
});

test("consent: anything but an exact match is auto-declined without asking", async () => {
  const { gate, asked } = gateWith();
  const plan = planDisclosure(richHousehold(), { capability: "hazard_check" }, DESKS.hazard);
  if (!plan.ok) throw new Error(plan.reason);
  gate.expect(plan);
  const host = hostOf(DESKS.hazard.origin);
  const variants = [
    `${plan.sentence} Also, the family lives at 12 Example Street.`,
    plan.sentence.replace(/area \w+/, "area tdr1wxyz"),
    plan.sentence.toUpperCase(),
    `"${plan.sentence}"`,
    "",
  ];
  for (const requestText of variants) assert.equal(await gate.onConsent({ kind: "network", peerOrigin: host, requestText }), "decline");
  assert.equal(await gate.onConsent({ kind: "network", peerOrigin: "evil.example", requestText: plan.sentence }), "decline", "unknown desk");
  assert.equal(await gate.onConsent({ kind: "network", peerOrigin: hostOf(DESKS.shelter.origin), requestText: plan.sentence }), "decline", "right sentence, wrong desk");
  assert.equal(await gate.onConsent({ kind: "mcp", peerOrigin: host, requestText: plan.sentence }), "decline", "MCP is never used");
  assert.equal(asked.length, 0, "the visitor is never asked about a request Lantern did not prepare");
  assert.equal(await gate.onConsent({ kind: "network", peerOrigin: host, requestText: `  ${plan.sentence}\n` }), "allow", "surrounding whitespace is ignored");
  assert.ok(gate.receipts().slice(0, -1).every((r) => r.decision === "auto_declined"));
});

test("consent: never returns 'always', expires, and records declines", async () => {
  const { gate, answers, tick } = gateWith();
  const h = richHousehold();
  const host = hostOf(DESKS.care.origin);
  const results = [];
  for (const answer of ["always", "decline", "allow", "garbage"]) {
    const plan = planDisclosure(h, { capability: "care_find", careKinds: ["hospital"] }, DESKS.care);
    if (!plan.ok) throw new Error(plan.reason);
    gate.expect(plan);
    answers.push(answer);
    results.push(await gate.onConsent({ kind: "network", peerOrigin: host, requestText: plan.sentence }));
  }
  assert.deepEqual(results, ["allow", "decline", "allow", "decline"]);
  assert.match(gate.receipts()[0].reason, /always treated as once/);
  const plan = planDisclosure(h, { capability: "care_find" }, DESKS.care);
  if (!plan.ok) throw new Error(plan.reason);
  gate.expect(plan);
  tick(11 * 60 * 1000);
  assert.equal(await gate.onConsent({ kind: "network", peerOrigin: host, requestText: plan.sentence }), "decline", "expired after 10 minutes");
  assert.equal(gate.pendingCount(), 0);
});

test("consent: a visitor card that throws counts as decline; storage errors do not change decisions", async () => {
  const gate = createConsentGate({ desks: [DESKS.hazard], ask: () => { throw new Error("card crashed"); }, onReceipt: () => { throw new Error("disk full"); } });
  const plan = planDisclosure(richHousehold(), { capability: "hazard_check" }, DESKS.hazard);
  if (!plan.ok) throw new Error(plan.reason);
  gate.expect(plan);
  assert.equal(await gate.onConsent({ kind: "network", peerOrigin: hostOf(DESKS.hazard.origin), requestText: plan.sentence }), "decline");
  assert.equal(gate.receipts()[0].decision, "declined");
});

test("consent: expect() refuses plans for unknown or mismatched desks", () => {
  const { gate } = gateWith();
  const h = richHousehold();
  const elsewhere = planDisclosure(h, { capability: "hazard_check" }, { type: "hazard", origin: "https://other-hazard.example" });
  assert.equal(gate.expect(elsewhere).ok, false);
  const wrongType = planDisclosure(h, { capability: "hazard_check" }, { type: "hazard", origin: DESKS.shelter.origin });
  assert.equal(gate.expect(wrongType).ok, false);
  assert.equal(gate.expect(/** @type {any} */ ({ ok: false })).ok, false);
});

// ---------------- receipts ----------------

test("receipts: deterministic ids, export and tamper-evident import", () => {
  const input = { destinationOrigin: "https://hazard.lantern.example", exactSentence: "Active official alerts ...", fields: [{ name: "area_cell", precision: "geohash-5" }], decision: "allowed", reason: "visitor allowed", timestamp: Date.parse("2026-12-18T12:00:00Z") };
  const a = createReceipt(input);
  assert.equal(a.id, createReceipt(input).id);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.fields));
  const doc = exportReceipts([a], Date.parse("2026-12-18T13:00:00Z"));
  const back = parseReceipts(doc);
  assert.equal(back.ok, true);
  if (back.ok) assert.deepEqual(back.receipts[0], a);
  const tampered = doc.replace("Active official alerts ...", "Something else");
  assert.equal(parseReceipts(tampered).ok, false);
  assert.equal(parseReceipts("{").ok, false);
  assert.throws(() => createReceipt({ ...input, decision: "maybe" }));
});
