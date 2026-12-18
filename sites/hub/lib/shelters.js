// shelters.js: the community shelter record, validation, and constraint matching.
//
// Hard safety needs exclude a shelter only when the record says "no" (false). An
// unknown value (null) keeps the shelter, flagged and ranked lower, because dropping
// it could hide the only option. Stale data is ranked lower and flagged, never hidden.

import { cleanText, safeId, safeUrl } from "./sanitize.js";
import { isLatLon, haversineKm } from "./geo.js";
import { freshness, formatAge, toIso } from "./freshness.js";

export const SHELTER_STATUSES = Object.freeze(["open", "full", "closed", "unknown"]);
export const SHELTER_SOURCES = Object.freeze(["community", "osm", "demo"]);

/**
 * @import { LatLon } from "./geo.js"
 * @typedef {object} Shelter
 * @property {string} id
 * @property {string} name
 * @property {LatLon} location
 * @property {string | null} address  Public address of the shelter.
 * @property {{total: number | null, available: number | null}} capacity
 * @property {"open" | "full" | "closed" | "unknown"} status
 * @property {{wheelchair: boolean | null}} accessibility
 * @property {{mains: boolean | null, generator: boolean | null}} power
 * @property {boolean | null} medicalBay
 * @property {boolean | null} refrigeration
 * @property {{allowed: boolean | null}} pets
 * @property {string[]} languages
 * @property {{phone: string | null, url: string | null}} contact
 * @property {string | null} lastUpdated
 * @property {{name: string, url: string | null}} publisher
 * @property {"community" | "osm" | "demo"} source
 */

/**
 * @param {unknown} v
 * @returns {boolean | null}
 */
const tri = (v) => (v === true ? true : v === false ? false : null);

/**
 * @param {unknown} v
 * @param {number} max
 * @returns {number | null}
 */
const count = (v, max) => (Number.isInteger(v) && /** @type {number} */ (v) >= 0 && /** @type {number} */ (v) <= max ? /** @type {number} */ (v) : null);

/**
 * Validate and clean one shelter record from a desk's data file or an OSM import.
 * @param {unknown} input
 * @returns {{ok: true, shelter: Shelter} | {ok: false, errors: string[]}}
 */
export function validateShelter(input) {
  const r = /** @type {any} */ (input);
  const errors = [];
  if (!r || typeof r !== "object") return { ok: false, errors: ["not an object"] };
  const id = safeId(r.id);
  if (!id) errors.push("id: letters, digits, . _ : - (up to 80)");
  const name = cleanText(r.name, { maxLength: 120, multiline: false });
  if (!name) errors.push("name: required");
  if (!isLatLon(r.location)) errors.push("location: {lat, lon} required");
  if (!SHELTER_STATUSES.includes(r.status)) errors.push(`status: one of ${SHELTER_STATUSES.join(", ")}`);
  if (!SHELTER_SOURCES.includes(r.source)) errors.push(`source: one of ${SHELTER_SOURCES.join(", ")}`);
  const publisherName = cleanText(r.publisher?.name, { maxLength: 120, multiline: false });
  if (!publisherName) errors.push("publisher.name: required");
  const lastUpdated = r.lastUpdated === null || r.lastUpdated === undefined ? null : toIso(r.lastUpdated);
  if (r.lastUpdated && !lastUpdated) errors.push("lastUpdated: ISO date-time");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    shelter: {
      id: /** @type {string} */ (id),
      name,
      location: { lat: r.location.lat, lon: r.location.lon },
      address: r.address ? cleanText(r.address, { maxLength: 200, multiline: false }) : null,
      capacity: { total: count(r.capacity?.total, 100000), available: count(r.capacity?.available, 100000) },
      status: r.status,
      accessibility: { wheelchair: tri(r.accessibility?.wheelchair) },
      power: { mains: tri(r.power?.mains), generator: tri(r.power?.generator) },
      medicalBay: tri(r.medicalBay),
      refrigeration: tri(r.refrigeration),
      pets: { allowed: tri(r.pets?.allowed) },
      languages: Array.isArray(r.languages) ? [...new Set(r.languages.filter((/** @type {unknown} */ l) => typeof l === "string" && /^[a-z]{2,3}$/.test(l)))].slice(0, 10).map(String) : [],
      contact: {
        phone: r.contact?.phone ? cleanText(r.contact.phone, { maxLength: 30, multiline: false }) : null,
        url: safeUrl(r.contact?.url),
      },
      lastUpdated,
      publisher: { name: publisherName, url: safeUrl(r.publisher?.url) },
      source: r.source,
    },
  };
}

/**
 * @typedef {object} ShelterConstraints
 * @property {LatLon} origin  Where the household is (an area-cell centre on a desk).
 * @property {number} partySize
 * @property {boolean} [wheelchair]
 * @property {boolean} [stepFree]
 * @property {boolean} [medicalPower]
 * @property {boolean} [refrigeration]
 * @property {number} [pets]
 * @property {string[]} [languages]
 * @property {boolean | null} [vehicle]
 * @property {"full" | "limited" | "wheelchair" | "bedbound"} [mobility]
 * @property {number} [maxDistanceKm]
 * @property {number} [originUncertaintyKm]  For example the half-diagonal of the area cell.
 */

/**
 * @typedef {object} ShelterMatch
 * @property {Shelter} shelter
 * @property {number} distanceKm  Straight line.
 * @property {number} score
 * @property {import("./freshness.js").Freshness} freshness
 * @property {string[]} flags
 * @property {string[]} unknowns
 * @property {string} explanation
 */

/**
 * Filter and rank shelters for a household's constraints.
 * @param {ShelterConstraints} c
 * @param {Shelter[]} shelters  Already validated.
 * @param {{now: number, limit?: number, staleAfterHours?: number}} options
 * @returns {{matches: ShelterMatch[], excluded: {id: string, name: string, reasons: string[]}[]}}
 */
export function matchShelters(c, shelters, options) {
  const maxDistanceKm = c.maxDistanceKm ?? 50;
  const walkingRangeKm = c.mobility === "full" || !c.mobility ? 3 : c.mobility === "limited" ? 1 : 0.5;
  /** @type {ShelterMatch[]} */
  const matches = [];
  const excluded = [];
  for (const s of shelters) {
    const reasons = [];
    const flags = [];
    const unknowns = [];
    let score = 100;
    const distanceKm = Math.round(haversineKm(c.origin, s.location) * 10) / 10;
    if (distanceKm > maxDistanceKm) reasons.push(`more than ${maxDistanceKm} km away`);
    if (s.status === "closed") reasons.push("reported closed");
    if (s.status === "full") reasons.push("reported full");
    if (s.capacity.available !== null && s.capacity.available < c.partySize && s.status !== "closed") reasons.push(`reports ${s.capacity.available} places free, ${c.partySize} needed`);
    if ((c.wheelchair || c.stepFree) && s.accessibility.wheelchair === false) reasons.push("not wheelchair accessible");
    if (c.medicalPower && s.power.mains === false && s.power.generator === false) reasons.push("no power for medical devices");
    if (reasons.length) { excluded.push({ id: s.id, name: s.name, reasons }); continue; }

    if (s.status === "unknown") { unknowns.push("whether it is open"); score -= 15; }
    if (s.capacity.available === null) { unknowns.push("free places"); score -= 5; }
    if ((c.wheelchair || c.stepFree) && s.accessibility.wheelchair === null) { unknowns.push("wheelchair access"); score -= 15; }
    if (c.medicalPower) {
      if (s.power.generator === true) score += 5;
      else if (s.power.mains !== true) { unknowns.push("power for medical devices"); score -= 15; }
      else flags.push("mains power only, no generator listed");
    }
    if (c.refrigeration && s.refrigeration !== true) { if (s.refrigeration === false) flags.push("no fridge for medicine"); else unknowns.push("fridge for medicine"); score -= 5; }
    if (c.pets && c.pets > 0) {
      if (s.pets.allowed === false) { flags.push("pets not accepted"); score -= 20; }
      else if (s.pets.allowed === null) { unknowns.push("whether pets are accepted"); score -= 5; }
    }
    if (c.languages?.length && s.languages.some((l) => c.languages?.includes(l))) score += 3;
    score -= distanceKm * 2;
    if (c.vehicle === false && distanceKm > walkingRangeKm) { flags.push(`about ${distanceKm.toFixed(1)} km, which is far on foot for this household`); score -= 10; }

    const fresh = freshness(s.lastUpdated, options.now, { staleAfterHours: options.staleAfterHours ?? 24 });
    if (fresh.status === "stale") { flags.push(`STALE: updated ${formatAge(fresh.ageHours)} ago`); score -= 15; }
    if (fresh.status === "very_stale") { flags.push(`VERY STALE: updated ${formatAge(fresh.ageHours)} ago`); score -= 30; }
    if (fresh.status === "unknown") { flags.push("STALE: no update time"); score -= 30; }
    if (s.source === "osm") { flags.push("UNVERIFIED: OpenStreetMap place, not a confirmed shelter"); score -= 25; }
    if (s.source === "demo") flags.push("DEMO DATA");

    matches.push({ shelter: s, distanceKm, score: Math.round(score * 10) / 10, freshness: fresh, flags, unknowns, explanation: explainShelter(s, distanceKm, fresh, flags, unknowns, c) });
  }
  matches.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm || (a.shelter.id < b.shelter.id ? -1 : 1));
  return { matches: matches.slice(0, options.limit ?? 10), excluded };
}

/**
 * One plain explanation per match, built only from the record.
 * @param {Shelter} s
 * @param {number} distanceKm
 * @param {import("./freshness.js").Freshness} fresh
 * @param {string[]} flags
 * @param {string[]} unknowns
 * @param {ShelterConstraints} c
 */
function explainShelter(s, distanceKm, fresh, flags, unknowns, c) {
  const approx = c.originUncertaintyKm ? ` (±${Math.round(c.originUncertaintyKm * 10) / 10} km)` : "";
  const parts = [`${s.name}: ${distanceKm.toFixed(1)} km away in a straight line${approx}`];
  parts.push(s.status === "open" ? "reported open" : "open status unknown");
  if (s.capacity.available !== null) parts.push(`${s.capacity.available} places reported free`);
  if (c.wheelchair || c.stepFree) parts.push(`wheelchair access: ${s.accessibility.wheelchair === true ? "yes" : "unknown"}`);
  if (c.medicalPower) parts.push(`power for devices: ${s.power.generator ? "generator" : s.power.mains ? "mains" : "unknown"}`);
  if (c.pets) parts.push(`pets: ${s.pets.allowed === true ? "accepted" : s.pets.allowed === false ? "not accepted" : "unknown"}`);
  parts.push(fresh.updatedAt ? `updated ${formatAge(fresh.ageHours)} ago by ${s.publisher.name}` : `no update time, from ${s.publisher.name}`);
  let text = `${parts.join(", ")}.`;
  if (unknowns.length) text += ` Not known: ${unknowns.join(", ")}.`;
  if (flags.length) text += ` ${flags.join(". ")}.`;
  return text;
}
