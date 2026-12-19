#!/usr/bin/env node
// Validate a care desk's data file. Exits 1 on any problem.
//
//   node tools/validate-care.mjs [--desk sites/care-desk] [--file <care.json>]
//
// Checks: the JSON Schema (data/care.schema.json, with ajv); each resource against the core
// rules (validateCareResource); unique ids; each resource inside one of the file's areas;
// the areas match the care-desk entry in config/registry.json; and the DEMO DATA label on
// every demo record.
import Ajv2020 from "ajv/dist/2020.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateCareResource, bboxContains } from "../packages/core/src/index.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const desk = path.resolve(opt("--desk") || path.join(ROOT, "sites", "care-desk"));
const file = path.resolve(opt("--file") || path.join(desk, "data", "care.json"));
const problems = [];

const data = JSON.parse(readFileSync(file, "utf8"));
const schema = JSON.parse(readFileSync(path.join(desk, "data", "care.schema.json"), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: true });
const check = ajv.compile(schema);
if (!check(data)) {
  for (const e of check.errors || []) problems.push(`schema ${e.instancePath || "/"} ${e.message}`);
}

const registry = JSON.parse(readFileSync(path.join(ROOT, "config", "registry.json"), "utf8"));
const deskFolder = path.relative(ROOT, desk).split(path.sep).join("/");
const entry = registry.desks.find((d) => d.folder === deskFolder);
if (!entry) console.log(`note: ${deskFolder} is not in config/registry.json, so its areas are not compared with the registry (a template desk).`);
else {
  const want = JSON.stringify(entry.regions.map((r) => [r.id, r.bbox]));
  const have = JSON.stringify((data.areas || []).map((a) => [a.id, a.bbox]));
  if (want !== have) problems.push(`areas differ from the ${entry.network} regions in config/registry.json`);
}

const ids = new Set();
const resources = Array.isArray(data.resources) ? data.resources : [];
for (const [i, raw] of resources.entries()) {
  const at = `resources[${i}] ${raw && raw.id ? raw.id : ""}`.trim();
  const v = validateCareResource(raw);
  if (!v.ok) problems.push(...v.errors.map((e) => `${at}: ${e}`));
  if (raw && raw.id) {
    if (ids.has(raw.id)) problems.push(`${at}: duplicate id`);
    ids.add(raw.id);
  }
  if (raw && raw.location && Array.isArray(data.areas) && !data.areas.some((a) => bboxContains(a.bbox, raw.location))) {
    problems.push(`${at}: location is outside every area in this file`);
  }
  if (raw && raw.source === "demo") {
    if (!String(raw.name || "").startsWith("DEMO DATA:")) problems.push(`${at}: a demo record's name must start with "DEMO DATA:"`);
    if (!String(raw.publisher && raw.publisher.name || "").includes("DEMO DATA")) problems.push(`${at}: a demo record's publisher must say DEMO DATA`);
  }
}

if (problems.length) {
  console.error(`FAILED: ${problems.length} problem(s) in ${path.relative(ROOT, file)}`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OK: ${resources.length} care resources in ${data.areas.length} areas, ${path.relative(ROOT, file)}`);
