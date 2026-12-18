// registry.js: the list of desks the hub may call, by role and by area. Committing a new desk
// means adding one entry to config/registry.json; the hub reads that file, so it needs no code
// change. A desk with "global": true covers every point; otherwise it covers the points inside
// one of its region bounding boxes.

import { bboxContains, isLatLon } from "./geo.js";

export const DESK_ROLES = Object.freeze(["hazard", "shelter", "care"]);
export const DESK_STATUSES = Object.freeze(["demo", "live"]);

/**
 * @import { LatLon } from "./geo.js"
 * @typedef {{id: string, name: string, bbox: [number, number, number, number]}} Region
 * @typedef {object} Desk
 * @property {string} id
 * @property {"hazard" | "shelter" | "care"} role
 * @property {string} name
 * @property {string} network      The network name in the desk's manifest.
 * @property {string} origin       Where the desk is served, as an origin with no path.
 * @property {string} folder       The desk's folder in this repository.
 * @property {"demo" | "live"} status
 * @property {boolean} global      True when the desk covers any point.
 * @property {Region[]} regions    Curated areas; a desk may also be global.
 */

/**
 * Check a registry file. Returns the problems (empty when valid).
 * @param {unknown} input
 * @returns {string[]}
 */
export function validateRegistry(input) {
  const r = /** @type {any} */ (input);
  const problems = [];
  if (!r || typeof r !== "object") return ["registry: not an object"];
  if (r.version !== 1) problems.push("version: must be 1");
  if (!Array.isArray(r.desks) || r.desks.length === 0) return [...problems, "desks: a non-empty list"];
  const ids = new Set();
  r.desks.forEach((d, i) => {
    const at = `desks[${i}]`;
    if (!d || typeof d !== "object") { problems.push(`${at}: not an object`); return; }
    if (typeof d.id !== "string" || !/^[a-z][a-z0-9-]{1,40}$/.test(d.id)) problems.push(`${at}.id: lower-case letters, digits and hyphens`);
    else if (ids.has(d.id)) problems.push(`${at}.id: duplicate ${d.id}`);
    else ids.add(d.id);
    if (!DESK_ROLES.includes(d.role)) problems.push(`${at}.role: one of ${DESK_ROLES.join(", ")}`);
    if (typeof d.name !== "string" || !d.name) problems.push(`${at}.name: required`);
    if (typeof d.network !== "string" || !/^[a-z][a-z0-9_]{1,60}$/.test(d.network)) problems.push(`${at}.network: a network name`);
    if (typeof d.origin !== "string" || !/^https?:\/\/[^/\s]+$/.test(d.origin)) problems.push(`${at}.origin: an http(s) origin with no path`);
    if (typeof d.folder !== "string" || d.folder.startsWith("/") || d.folder.includes("..")) problems.push(`${at}.folder: a relative path inside the repository`);
    if (!DESK_STATUSES.includes(d.status)) problems.push(`${at}.status: one of ${DESK_STATUSES.join(", ")}`);
    if (typeof d.global !== "boolean") problems.push(`${at}.global: true or false`);
    if (!Array.isArray(d.regions)) problems.push(`${at}.regions: a list`);
    else {
      d.regions.forEach((g, j) => {
        const bboxOk = Array.isArray(g.bbox) && g.bbox.length === 4 && g.bbox.every((n) => typeof n === "number" && Number.isFinite(n))
          && g.bbox[0] >= -90 && g.bbox[2] <= 90 && g.bbox[0] <= g.bbox[2] && g.bbox[1] >= -180 && g.bbox[3] <= 180;
        if (typeof g.id !== "string" || !g.id) problems.push(`${at}.regions[${j}].id: required`);
        if (!bboxOk) problems.push(`${at}.regions[${j}].bbox: [south, west, north, east] in degrees`);
      });
    }
    if (d.global === false && Array.isArray(d.regions) && d.regions.length === 0) problems.push(`${at}: a desk that is not global needs at least one region`);
  });
  return problems;
}

/**
 * The desks of one role that cover a point, global ones first, then curated areas.
 * @param {{desks: Desk[]}} registry  Already validated.
 * @param {LatLon} point
 * @param {"hazard" | "shelter" | "care"} role
 * @returns {{desk: Desk, region: Region | null}[]}  region is null for a global desk.
 */
export function desksFor(registry, point, role) {
  if (!isLatLon(point)) return [];
  /** @type {{desk: Desk, region: Region | null}[]} */
  const out = [];
  for (const desk of registry.desks) {
    if (desk.role !== role) continue;
    if (desk.global) out.push({ desk, region: null });
    for (const region of desk.regions) {
      if (bboxContains(region.bbox, point)) out.push({ desk, region });
    }
  }
  return out.sort((a, b) => Number(b.region === null) - Number(a.region === null));
}
