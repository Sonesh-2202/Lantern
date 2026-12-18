// care.js: care and utility resources (hospitals, clinics, pharmacies, oxygen, power
// backup, cooling centres), validation and nearest-by-kind matching.

import { cleanText, safeId, safeUrl } from "./sanitize.js";
import { isLatLon, haversineKm } from "./geo.js";
import { freshness, formatAge, toIso } from "./freshness.js";
import { CARE_KINDS } from "./disclosure.js";

export { CARE_KINDS };
export const CARE_STATUSES = Object.freeze(["open", "closed", "limited", "unknown"]);

/**
 * @import { LatLon } from "./geo.js"
 * @typedef {object} CareResource
 * @property {string} id
 * @property {string} name
 * @property {string} kind
 * @property {LatLon} location
 * @property {string | null} address
 * @property {"open" | "closed" | "limited" | "unknown"} status
 * @property {string | null} hours
 * @property {boolean | null} backupPower
 * @property {string[]} services
 * @property {{phone: string | null, url: string | null}} contact
 * @property {string | null} lastUpdated
 * @property {{name: string, url: string | null}} publisher
 * @property {"community" | "osm" | "demo"} source
 */

/**
 * @param {unknown} input
 * @returns {{ok: true, resource: CareResource} | {ok: false, errors: string[]}}
 */
export function validateCareResource(input) {
  const r = /** @type {any} */ (input);
  const errors = [];
  if (!r || typeof r !== "object") return { ok: false, errors: ["not an object"] };
  const id = safeId(r.id);
  if (!id) errors.push("id: letters, digits, . _ : - (up to 80)");
  const name = cleanText(r.name, { maxLength: 120, multiline: false });
  if (!name) errors.push("name: required");
  if (!CARE_KINDS.includes(r.kind)) errors.push(`kind: one of ${CARE_KINDS.join(", ")}`);
  if (!isLatLon(r.location)) errors.push("location: {lat, lon} required");
  if (!CARE_STATUSES.includes(r.status)) errors.push(`status: one of ${CARE_STATUSES.join(", ")}`);
  if (!["community", "osm", "demo"].includes(r.source)) errors.push("source: community, osm or demo");
  const publisherName = cleanText(r.publisher?.name, { maxLength: 120, multiline: false });
  if (!publisherName) errors.push("publisher.name: required");
  const lastUpdated = r.lastUpdated === null || r.lastUpdated === undefined ? null : toIso(r.lastUpdated);
  if (r.lastUpdated && !lastUpdated) errors.push("lastUpdated: ISO date-time");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    resource: {
      id: /** @type {string} */ (id), name, kind: r.kind,
      location: { lat: r.location.lat, lon: r.location.lon },
      address: r.address ? cleanText(r.address, { maxLength: 200, multiline: false }) : null,
      status: r.status,
      hours: r.hours ? cleanText(r.hours, { maxLength: 120, multiline: false }) : null,
      backupPower: r.backupPower === true ? true : r.backupPower === false ? false : null,
      services: Array.isArray(r.services) ? r.services.slice(0, 20).map((/** @type {unknown} */ s) => cleanText(s, { maxLength: 60, multiline: false })).filter(Boolean) : [],
      contact: { phone: r.contact?.phone ? cleanText(r.contact.phone, { maxLength: 30, multiline: false }) : null, url: safeUrl(r.contact?.url) },
      lastUpdated,
      publisher: { name: publisherName, url: safeUrl(r.publisher?.url) },
      source: r.source,
    },
  };
}

/**
 * @typedef {object} CareMatch
 * @property {CareResource} resource
 * @property {number} distanceKm
 * @property {import("./freshness.js").Freshness} freshness
 * @property {string[]} flags
 * @property {string} explanation
 */

/**
 * The nearest usable resources of each requested kind.
 * @param {{origin: LatLon, kinds: string[], medicalPower?: boolean, maxDistanceKm?: number, perKind?: number}} needs
 * @param {CareResource[]} resources  Already validated.
 * @param {{now: number, staleAfterHours?: number}} options
 * @returns {{byKind: Record<string, CareMatch[]>, missingKinds: string[]}}
 */
export function matchCare(needs, resources, options) {
  const maxDistanceKm = needs.maxDistanceKm ?? 50;
  const perKind = needs.perKind ?? 3;
  /** @type {Record<string, CareMatch[]>} */
  const byKind = {};
  const missingKinds = [];
  for (const kind of CARE_KINDS.filter((k) => needs.kinds.includes(k))) {
    const list = [];
    for (const r of resources) {
      if (r.kind !== kind || r.status === "closed") continue;
      const distanceKm = Math.round(haversineKm(needs.origin, r.location) * 10) / 10;
      if (distanceKm > maxDistanceKm) continue;
      const fresh = freshness(r.lastUpdated, options.now, { staleAfterHours: options.staleAfterHours ?? 24 });
      const flags = [];
      if (fresh.status === "stale") flags.push(`STALE: updated ${formatAge(fresh.ageHours)} ago`);
      if (fresh.status === "very_stale") flags.push(`VERY STALE: updated ${formatAge(fresh.ageHours)} ago`);
      if (fresh.status === "unknown") flags.push("STALE: no update time");
      if (r.source === "osm") flags.push("UNVERIFIED: OpenStreetMap place; opening hours and backup power unknown");
      if (r.source === "demo") flags.push("DEMO DATA");
      if (needs.medicalPower && r.kind !== "power_backup" && r.backupPower !== true) flags.push(`backup power: ${r.backupPower === false ? "no" : "unknown"}`);
      if (r.status === "limited") flags.push("limited service reported");
      const penalty = (fresh.status === "fresh" ? 0 : 10) + (r.source === "osm" ? 5 : 0) + (r.status === "unknown" ? 3 : 0);
      list.push({ resource: r, distanceKm, freshness: fresh, flags, penalty, explanation: explainCare(r, distanceKm, fresh, flags) });
    }
    list.sort((a, b) => (a.distanceKm + a.penalty) - (b.distanceKm + b.penalty) || (a.resource.id < b.resource.id ? -1 : 1));
    byKind[kind] = list.slice(0, perKind).map(({ penalty, ...m }) => m);
    if (!byKind[kind].length) missingKinds.push(kind);
  }
  return { byKind, missingKinds };
}

/**
 * @param {CareResource} r
 * @param {number} distanceKm
 * @param {import("./freshness.js").Freshness} fresh
 * @param {string[]} flags
 */
function explainCare(r, distanceKm, fresh, flags) {
  const parts = [`${r.name} (${r.kind.replace(/_/g, " ")}): ${distanceKm.toFixed(1)} km away in a straight line`];
  parts.push(r.status === "open" ? "reported open" : r.status === "limited" ? "limited service" : "open status unknown");
  if (r.hours) parts.push(`hours: ${r.hours}`);
  parts.push(fresh.updatedAt ? `updated ${formatAge(fresh.ageHours)} ago by ${r.publisher.name}` : `no update time, from ${r.publisher.name}`);
  return `${parts.join(", ")}.${flags.length ? ` ${flags.join(". ")}.` : ""}`;
}
