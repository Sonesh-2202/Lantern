// checks.mjs: the community desk data checks, in plain language, for a browser or a test.
// It applies the same rules as tools/validate-shelters.mjs and tools/validate-care.mjs, using
// the same schema files (sites/*/data/*.schema.json) and the same core record rules
// (packages/core), with no file system access.
//
// A check returns the list of problems as sentences. An empty list means the data passes.

import { validateShelter, validateCareResource, bboxContains } from "../../packages/core/src/index.js";
import { validateSchema } from "./schema-lite.mjs";

/** Words for JSON types, as a person would say them. */
const TYPE_WORDS = {
  string: "text",
  integer: "a whole number",
  number: "a number",
  boolean: "true or false",
  null: "empty",
  object: "an object",
  array: "a list",
};
const ACTUAL_WORDS = {
  string: "text",
  integer: "a whole number",
  number: "a decimal number",
  boolean: "true or false",
  null: "empty",
  object: "an object",
  array: "a list",
};

/**
 * Which file this is.
 * @param {unknown} data
 * @returns {"shelters" | "care" | null}
 */
export function detectKind(data) {
  const d = /** @type {any} */ (data);
  if (d && typeof d === "object" && !Array.isArray(d)) {
    if (Array.isArray(d.shelters)) return "shelters";
    if (Array.isArray(d.resources)) return "care";
  }
  return null;
}

/**
 * The name of one record in a sentence: "Shelter 3 (riverside-school)".
 * @param {"shelters" | "resources"} list
 * @param {number} index
 * @param {unknown} record
 */
function recordLabel(list, index, record) {
  const noun = list === "shelters" ? "Shelter" : "Care resource";
  const id = record && typeof record === "object" && typeof (/** @type {any} */ (record).id) === "string" ? ` (${/** @type {any} */ (record).id})` : "";
  return `${noun} ${index + 1}${id}`;
}

/**
 * One schema problem as a sentence.
 * @param {{path: string, keyword: string, params: Record<string, any>}} issue
 * @param {unknown} data
 * @returns {string}
 */
export function describeSchemaIssue(issue, data) {
  const parts = issue.path.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  const d = /** @type {any} */ (data);
  let where = "The file";
  let field = parts.slice();
  if (parts.length >= 2 && (parts[0] === "shelters" || parts[0] === "resources") && /^\d+$/.test(parts[1])) {
    const index = Number(parts[1]);
    where = recordLabel(/** @type {"shelters" | "resources"} */ (parts[0]), index, d?.[parts[0]]?.[index]);
    field = parts.slice(2);
  }
  const name = field.length ? field.join(".") : "";
  const at = name ? `${where}, field "${name}"` : where;
  const p = issue.params;
  switch (issue.keyword) {
    case "required": return `${where} is missing "${p.missing}".`;
    case "type": {
      const wanted = (Array.isArray(p.expected) ? p.expected : [p.expected]).map((t) => TYPE_WORDS[t] || t);
      return `${at} must be ${wanted.join(" or ")}, not ${ACTUAL_WORDS[p.actual] || p.actual}.`;
    }
    case "enum": return `${at} must be one of: ${p.allowed.map((v) => `"${v}"`).join(", ")}.`;
    case "const": return `${at} must be exactly "${p.expected}".`;
    case "minimum": return `${at} must be ${p.limit} or more.`;
    case "maximum": return `${at} must be ${p.limit} or less.`;
    case "minLength": return `${at} must have at least ${p.limit} characters.`;
    case "maxLength": return `${at} must have at most ${p.limit} characters.`;
    case "pattern": return `${at} is not in the required format.`;
    case "minItems": return `${at} must list at least ${p.limit} item(s).`;
    case "maxItems": return `${at} must list at most ${p.limit} item(s).`;
    case "additionalProperties": return `${where}${name ? `, field "${name}"` : ""} is not a known field. Remove "${p.name}".`;
    default: return `${at} does not match the schema.`;
  }
}

/**
 * Check a shelters file or a care file.
 * @param {unknown} data  The parsed JSON.
 * @param {{shelters?: any, care?: any}} schemas  The parsed schema files.
 * @returns {{kind: "shelters" | "care" | null, problems: string[], records: number, areas: number}}
 */
export function checkDocument(data, schemas) {
  const kind = detectKind(data);
  if (!kind) {
    return {
      kind: null,
      problems: ['This is neither a shelters file (it needs a "shelters" list) nor a care file (it needs a "resources" list).'],
      records: 0,
      areas: 0,
    };
  }
  const d = /** @type {any} */ (data);
  const list = kind === "shelters" ? "shelters" : "resources";
  const schema = kind === "shelters" ? schemas.shelters : schemas.care;
  if (!schema) return { kind, problems: ["The schema for this file could not be loaded."], records: 0, areas: 0 };

  /** @type {string[]} */
  const problems = [];
  const { issues, unsupported } = validateSchema(schema, data);
  for (const u of unsupported) problems.push(`This checker cannot read part of the schema (${u}). Use tools/validate-${kind === "shelters" ? "shelters" : "care"}.mjs on the command line.`);
  for (const issue of issues) problems.push(describeSchemaIssue(issue, data));

  const areas = Array.isArray(d.areas) ? d.areas : [];
  const records = Array.isArray(d[list]) ? d[list] : [];
  // A record the schema already flags is described once, by the schema. The core rules then
  // run only on records the schema accepts, so the same fault is not reported twice.
  const schemaFailed = new Set(issues.map((i) => Number((i.path.match(new RegExp(`^/${list}/(\\d+)`)) || [])[1])).filter((n) => Number.isInteger(n)));
  const ids = new Set();
  records.forEach((raw, i) => {
    const label = recordLabel(/** @type {"shelters" | "resources"} */ (list), i, raw);
    if (!schemaFailed.has(i)) {
      const v = kind === "shelters" ? validateShelter(raw) : validateCareResource(raw);
      if (!v.ok) for (const e of v.errors) problems.push(`${label}: ${e}`);
    }
    if (raw && typeof raw === "object" && typeof raw.id === "string") {
      if (ids.has(raw.id)) problems.push(`${label}: this id is already used by another record.`);
      ids.add(raw.id);
    }
    if (raw && raw.location && areas.length && !areas.some((a) => a && bboxContains(a.bbox, raw.location))) {
      problems.push(`${label}: the location is outside every area in this file.`);
    }
    if (raw && raw.source === "demo") {
      if (!String(raw.name || "").startsWith("DEMO DATA:")) problems.push(`${label}: a demo record's name must start with "DEMO DATA:".`);
      if (!String(raw.publisher?.name || "").includes("DEMO DATA")) problems.push(`${label}: a demo record's publisher must say DEMO DATA.`);
    }
  });
  return { kind, problems, records: records.length, areas: areas.length };
}
