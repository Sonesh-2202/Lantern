// The browser validator's checks: the real data passes; the schema checker agrees with ajv
// (the tool the command line uses) on valid and broken copies; unsupported schema keywords
// fail closed; and every problem is a plain sentence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { checkDocument, describeSchemaIssue, detectKind } from "../validator/checks.mjs";
import { validateSchema } from "../validator/schema-lite.mjs";

const ROOT = new URL("../../", import.meta.url);
const read = (/** @type {string} */ p) => JSON.parse(readFileSync(new URL(p, ROOT), "utf8"));
const schemas = {
  shelters: read("sites/shelter-desk/data/shelters.schema.json"),
  care: read("sites/care-desk/data/care.schema.json"),
};
const shelters = read("sites/shelter-desk/data/shelters.json");
const care = read("sites/care-desk/data/care.json");
const ajvFor = (/** @type {any} */ schema) => new Ajv2020({ allErrors: true, strict: true }).compile(schema);
const clone = (/** @type {unknown} */ v) => JSON.parse(JSON.stringify(v));

test("validator: the shipped shelter and care files pass, in the browser checks too", () => {
  const s = checkDocument(shelters, schemas);
  assert.equal(s.kind, "shelters");
  assert.deepEqual(s.problems, []);
  assert.ok(s.records >= 1 && s.areas >= 1);
  const c = checkDocument(care, schemas);
  assert.equal(c.kind, "care");
  assert.deepEqual(c.problems, []);
});

test("validator: the schema checker and ajv agree on valid and broken copies", () => {
  /** @type {[string, any, any][]} */
  const cases = [
    ["shelters", schemas.shelters, shelters],
    ["care", schemas.care, care],
  ];
  const broken = [
    (/** @type {any} */ d) => { delete d.areas; },
    (/** @type {any} */ d) => { d.version = 2; },
    (/** @type {any} */ d) => { d.shelters[0].status = "maybe"; },
    (/** @type {any} */ d) => { d.shelters[0].capacity.available = "lots"; },
    (/** @type {any} */ d) => { d.shelters[0].rogueField = true; },
    (/** @type {any} */ d) => { delete d.shelters[0].name; },
    (/** @type {any} */ d) => { d.shelters.push({ id: "x y", name: "" }); },
    (/** @type {any} */ d) => { d.areas[0].bbox = ["not", "numbers"]; },
    (/** @type {any} */ d) => { d.resources = d.shelters; delete d.shelters; },
  ];
  for (const [kind, schema, good] of cases) {
    const validate = ajvFor(schema);
    assert.equal(validateSchema(schema, good).issues.length, 0, `${kind}: the good file has no schema issues`);
    assert.equal(validate(good), true, `${kind}: ajv agrees the good file is valid`);
  }
  for (const [index, mutate] of broken.entries()) {
    for (const [kind, schema, good] of cases) {
      const bad = clone(good);
      try { mutate(bad); } catch { continue; }
      const ajvOk = ajvFor(schema)(bad);
      const liteOk = validateSchema(schema, bad).issues.length === 0;
      assert.equal(liteOk, ajvOk, `${kind} case ${index}: schema checker says ${liteOk}, ajv says ${ajvOk}`);
    }
  }
});

test("validator: an unsupported schema keyword is reported, never silently skipped", () => {
  const schema = { type: "object", properties: { a: { oneOf: [{ type: "string" }, { type: "number" }] } } };
  const r = validateSchema(schema, { a: true });
  assert.deepEqual(r.unsupported, ["oneOf"]);
  assert.match(checkDocument({ shelters: [] }, { shelters: schema, care: schema }).problems[0], /cannot read part of the schema \(oneOf\)/);
  // A keyword hidden under a property the data does not have is still found.
  const hidden = { type: "object", properties: { never: { patternProperties: {} } } };
  assert.deepEqual(validateSchema(hidden, {}).unsupported, ["patternProperties"]);
});

test("validator: problems are plain sentences that name the record and the field", () => {
  const bad = clone(shelters);
  bad.shelters[0].capacity.available = "lots";
  bad.shelters[1].status = "maybe";
  delete bad.shelters[2].name;
  const r = checkDocument(bad, schemas);
  assert.ok(r.problems.some((p) => /^Shelter 1 \(demo-houston-community-hall\), field "capacity\.available" must be .+, not text\.$/.test(p)), r.problems.join("\n"));
  assert.equal(r.problems.filter((p) => /^Shelter 3 .* is missing "name"\.$/.test(p)).length, 1, "a missing name is reported once, not by both checks");
  assert.ok(r.problems.some((p) => /^Shelter 2 \(.*\), field "status" must be one of: /.test(p)), r.problems.join("\n"));
  assert.ok(r.problems.some((p) => /is missing "name"/.test(p)), r.problems.join("\n"));
  for (const p of r.problems) assert.doesNotMatch(p, /\/shelters\/|#\/|instancePath/, `no JSON jargon: ${p}`);
});

test("validator: rules the schema cannot express are checked: duplicate ids, places outside areas, DEMO labels", () => {
  const bad = clone(care);
  bad.resources[1].id = bad.resources[0].id;
  bad.resources[2].name = "Not labelled";
  bad.resources[3].location = { lat: 0, lon: 0 };
  const r = checkDocument(bad, schemas);
  assert.ok(r.problems.some((p) => /this id is already used by another record/.test(p)), r.problems.join("\n"));
  assert.ok(r.problems.some((p) => /a demo record's name must start with "DEMO DATA:"/.test(p)));
  assert.ok(r.problems.some((p) => /outside every area in this file/.test(p)));
});

test("validator: a file that is neither kind gets one clear sentence", () => {
  assert.equal(detectKind({ hello: 1 }), null);
  assert.equal(detectKind([]), null);
  const r = checkDocument({ hello: 1 }, schemas);
  assert.equal(r.kind, null);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /neither a shelters file/);
});

test("validator: describeSchemaIssue reads every keyword", () => {
  const data = { shelters: [{ id: "a1" }] };
  const at = (/** @type {string} */ path, /** @type {string} */ keyword, /** @type {Record<string, any>} */ params) => describeSchemaIssue({ path, keyword, params }, data);
  assert.equal(at("/shelters/0", "required", { missing: "name" }), 'Shelter 1 (a1) is missing "name".');
  assert.equal(at("/shelters/0/status", "enum", { allowed: ["open", "closed"] }), 'Shelter 1 (a1), field "status" must be one of: "open", "closed".');
  assert.equal(at("/shelters/0/capacity", "type", { expected: "integer", actual: "string" }), 'Shelter 1 (a1), field "capacity" must be a whole number, not text.');
  assert.equal(at("/shelters/0/x", "minimum", { limit: 0 }), 'Shelter 1 (a1), field "x" must be 0 or more.');
  assert.equal(at("/shelters/0", "additionalProperties", { name: "extra" }), 'Shelter 1 (a1) is not a known field. Remove "extra".');
  assert.equal(at("", "maxItems", { limit: 3 }), "The file must list at most 3 item(s).");
});
