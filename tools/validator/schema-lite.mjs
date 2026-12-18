// schema-lite.mjs: checks JSON data against the JSON Schema keywords the Lantern data schemas
// use, in plain JavaScript, so the browser validator needs no build step and no network.
//
// It supports: $ref to "#/..." pointers, $defs, type (one or several), properties, required,
// additionalProperties (false or a schema), items, minItems, maxItems, enum, const, minimum,
// maximum, minLength, maxLength and pattern. A keyword outside that list is reported as an
// error ("this schema uses X, which this checker does not support"), never skipped, so a
// schema change cannot make the checker silently pass bad data.
//
// tools/test/validator.test.mjs checks it against ajv on the real schemas and fixtures.

const ANNOTATIONS = new Set(["$schema", "$id", "$defs", "$comment", "title", "description", "default", "examples", "definitions"]);
const KEYWORDS = new Set([
  "$ref", "type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems",
  "enum", "const", "minimum", "maximum", "minLength", "maxLength", "pattern",
]);

/**
 * @typedef {object} SchemaIssue
 * @property {string} path  JSON pointer to the value, such as "/shelters/3/capacity/available"; "" for the root.
 * @property {string} keyword  The schema keyword that failed.
 * @property {Record<string, unknown>} params  Details for the message: expected, actual, missing, allowed...
 */

/**
 * @param {unknown} v
 * @returns {string}
 */
function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

/**
 * @param {string} segment
 * @returns {string}
 */
const escapePointer = (segment) => String(segment).replace(/~/g, "~0").replace(/\//g, "~1");

/**
 * Check data against a schema.
 * @param {any} schema
 * @param {unknown} data
 * @returns {{issues: SchemaIssue[], unsupported: string[]}}
 */
export function validateSchema(schema, data) {
  /** @type {SchemaIssue[]} */
  const issues = [];
  /** @type {Set<string>} */
  const unsupported = new Set();
  /** @param {any} node @param {string} ptr @param {any} root */
  const walk = (node, ptr, root, value) => {
    if (node === true || node === undefined) return;
    if (node === false) { issues.push({ path: ptr, keyword: "false", params: {} }); return; }
    if (!node || typeof node !== "object") { unsupported.add(`a schema that is not an object at ${ptr || "/"}`); return; }
    for (const key of Object.keys(node)) {
      if (!ANNOTATIONS.has(key) && !KEYWORDS.has(key)) unsupported.add(key);
    }
    if (node.$ref !== undefined) {
      const target = resolve(root, String(node.$ref));
      if (target === undefined) { unsupported.add(`$ref ${node.$ref}`); return; }
      walk(target, ptr, root, value);
    }
    if (node.type !== undefined) {
      const allowed = Array.isArray(node.type) ? node.type : [node.type];
      const actual = typeOf(value);
      const ok = allowed.some((t) => t === actual || (t === "number" && actual === "integer"));
      if (!ok) { issues.push({ path: ptr, keyword: "type", params: { expected: allowed, actual } }); return; }
    }
    if (node.enum !== undefined && !node.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
      issues.push({ path: ptr, keyword: "enum", params: { allowed: node.enum } });
    }
    if (node.const !== undefined && JSON.stringify(node.const) !== JSON.stringify(value)) {
      issues.push({ path: ptr, keyword: "const", params: { expected: node.const } });
    }
    if (typeof value === "number") {
      if (node.minimum !== undefined && value < node.minimum) issues.push({ path: ptr, keyword: "minimum", params: { limit: node.minimum } });
      if (node.maximum !== undefined && value > node.maximum) issues.push({ path: ptr, keyword: "maximum", params: { limit: node.maximum } });
    }
    if (typeof value === "string") {
      const length = [...value].length;
      if (node.minLength !== undefined && length < node.minLength) issues.push({ path: ptr, keyword: "minLength", params: { limit: node.minLength } });
      if (node.maxLength !== undefined && length > node.maxLength) issues.push({ path: ptr, keyword: "maxLength", params: { limit: node.maxLength } });
      if (node.pattern !== undefined && !new RegExp(node.pattern, "u").test(value)) issues.push({ path: ptr, keyword: "pattern", params: { pattern: node.pattern } });
    }
    if (Array.isArray(value)) {
      if (node.minItems !== undefined && value.length < node.minItems) issues.push({ path: ptr, keyword: "minItems", params: { limit: node.minItems } });
      if (node.maxItems !== undefined && value.length > node.maxItems) issues.push({ path: ptr, keyword: "maxItems", params: { limit: node.maxItems } });
      if (node.items !== undefined) value.forEach((item, i) => walk(node.items, `${ptr}/${i}`, root, item));
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (Array.isArray(node.required)) {
        for (const name of node.required) if (!Object.prototype.hasOwnProperty.call(value, name)) {
          issues.push({ path: ptr, keyword: "required", params: { missing: name } });
        }
      }
      const props = node.properties || {};
      for (const [name, sub] of Object.entries(props)) {
        if (Object.prototype.hasOwnProperty.call(value, name)) walk(sub, `${ptr}/${escapePointer(name)}`, root, value[name]);
      }
      if (node.additionalProperties !== undefined) {
        for (const name of Object.keys(value)) {
          if (Object.prototype.hasOwnProperty.call(props, name)) continue;
          if (node.additionalProperties === false) issues.push({ path: `${ptr}/${escapePointer(name)}`, keyword: "additionalProperties", params: { name } });
          else if (node.additionalProperties !== true) walk(node.additionalProperties, `${ptr}/${escapePointer(name)}`, root, value[name]);
        }
      }
    }
  };
  scan(schema, unsupported);
  walk(schema, "", schema, data);
  return { issues, unsupported: [...unsupported] };
}

/**
 * Every keyword in the whole schema tree, reached or not, so an unsupported keyword is never
 * hidden by data that happens to skip it.
 * @param {any} node
 * @param {Set<string>} unsupported
 */
function scan(node, unsupported) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "properties" || key === "$defs" || key === "definitions") {
      for (const sub of Object.values(value || {})) scan(sub, unsupported);
    } else if (key === "items" || key === "additionalProperties") {
      if (value && typeof value === "object") scan(value, unsupported);
    } else if (!ANNOTATIONS.has(key) && !KEYWORDS.has(key)) {
      unsupported.add(key);
    }
  }
}

/**
 * @param {any} root
 * @param {string} ref
 * @returns {any} undefined when the pointer does not resolve
 */
function resolve(root, ref) {
  if (!ref.startsWith("#")) return undefined;
  let node = root;
  for (const part of ref.slice(1).split("/").filter(Boolean)) {
    const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!node || !Object.prototype.hasOwnProperty.call(node, key)) return undefined;
    node = node[key];
  }
  return node;
}
