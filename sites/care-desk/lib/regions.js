// regions.js: global-first source routing from config/regions.json.
// Any point on Earth gets the global sources; CAP feeds are added by bounding box.

import { bboxContains, isLatLon, haversineKm, roundCoord } from "./geo.js";
import { safeUrl, safeId } from "./sanitize.js";

/**
 * @import { LatLon } from "./geo.js"
 * @typedef {{id: string, kind: string, name: string, url: string, cors: boolean, label: string}} GlobalSource
 * @typedef {{id: string, authority: string, registerOid: string | null, format: string, url: string, cors: boolean,
 *   languages: string[], bboxes: import("./geo.js").BBox[], registerNote?: string, licence?: string}} CapFeed
 * @typedef {{id: string, name: string, center: LatLon, timeZone: string, languages: string[], emergencyNumber: string, capFeeds: string[]}} Preset
 * @typedef {{version: 1, global: GlobalSource[], capFeeds: CapFeed[], noCoverageNote: string, presets: Preset[], demo: Record<string, unknown>}} RegionsConfig
 */

export const CAP_FORMATS = Object.freeze(["nws-geojson", "cap-rss", "cap-atom", "sachet-html-index"]);

/**
 * Validate the regions config. Returns a list of problems (empty when valid).
 * @param {unknown} input
 * @returns {string[]}
 */
export function validateRegions(input) {
  const c = /** @type {any} */ (input);
  const problems = [];
  if (!c || c.version !== 1) return ["version must be 1"];
  const urlOk = (/** @type {unknown} */ u) => typeof u === "string" && !!safeUrl(u.replace(/\{lat\}/g, "0").replace(/\{lon\}/g, "0"));
  for (const g of c.global || []) if (!safeId(g.id) || !urlOk(g.url) || !g.label) problems.push(`global source ${g?.id}: needs id, https url and label`);
  const feedIds = new Set();
  for (const f of c.capFeeds || []) {
    if (!safeId(f.id) || feedIds.has(f.id)) problems.push(`cap feed ${f?.id}: needs a unique id`);
    feedIds.add(f.id);
    if (!urlOk(f.url)) problems.push(`cap feed ${f.id}: url must be https`);
    if (!CAP_FORMATS.includes(f.format)) problems.push(`cap feed ${f.id}: format must be one of ${CAP_FORMATS.join(", ")}`);
    if (!Array.isArray(f.bboxes) || !f.bboxes.length || !f.bboxes.every((/** @type {unknown} */ b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite))) problems.push(`cap feed ${f.id}: bboxes must be [south, west, north, east] lists`);
    if (typeof f.authority !== "string" || !f.authority) problems.push(`cap feed ${f.id}: needs an authority name`);
  }
  for (const p of c.presets || []) {
    if (!safeId(p.id) || !isLatLon(p.center) || !p.emergencyNumber || !p.timeZone) problems.push(`preset ${p?.id}: needs id, center, timeZone and emergencyNumber`);
    for (const id of p.capFeeds || []) if (!feedIds.has(id)) problems.push(`preset ${p.id}: unknown cap feed ${id}`);
  }
  if (typeof c.noCoverageNote !== "string" || !c.noCoverageNote) problems.push("noCoverageNote is required");
  return problems;
}

/**
 * Fill {lat} and {lon} in a URL template. Coordinates are rounded to 3 decimals
 * (about 100 m); callers should pass an area-cell centre, never a precise home location.
 * @param {string} template
 * @param {LatLon} point
 */
export function fillUrl(template, point) {
  return template.replace(/\{lat\}/g, String(roundCoord(point.lat, 3))).replace(/\{lon\}/g, String(roundCoord(point.lon, 3)));
}

/**
 * Which sources cover a point.
 * @param {LatLon} point
 * @param {RegionsConfig} config
 * @returns {{global: GlobalSource[], capFeeds: CapFeed[], coverage: "cap" | "none", note: string | null, preset: Preset | null}}
 */
export function routeSources(point, config) {
  if (!isLatLon(point)) throw new RangeError("invalid point");
  const capFeeds = config.capFeeds.filter((f) => f.bboxes.some((b) => bboxContains(b, point)));
  return {
    global: config.global.slice(),
    capFeeds,
    coverage: capFeeds.length ? "cap" : "none",
    note: capFeeds.length ? null : config.noCoverageNote,
    preset: nearestPreset(point, config, 60),
  };
}

/**
 * The preset whose centre is within maxKm of a point, nearest first, or null.
 * @param {LatLon} point
 * @param {RegionsConfig} config
 * @param {number} maxKm
 */
export function nearestPreset(point, config, maxKm) {
  let best = null;
  let bestKm = Infinity;
  for (const p of config.presets) {
    const km = haversineKm(point, p.center);
    if (km <= maxKm && km < bestKm) { best = p; bestKm = km; }
  }
  return best;
}
