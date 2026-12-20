// osm.js: OpenStreetMap Overpass fallback for shelters and care, when no community desk
// covers an area. Every record is labelled unverified, with capacity, opening status and
// backup power unknown. OSM data is ODbL: desks must show "© OpenStreetMap contributors".

import { validateShelter } from "./shelters.js";
import { validateCareResource } from "./care.js";
import { isLatLon } from "./geo.js";

export const OSM_ATTRIBUTION = "© OpenStreetMap contributors (ODbL)";
export const OSM_LABEL = "Unverified OpenStreetMap data: capacity, opening status and backup power unknown";

/** Tag filters for each kind. Bus stops and picnic shelters are deliberately not included. */
const FILTERS = {
  shelter: ['["emergency"="assembly_point"]', '["social_facility"="shelter"]', '["amenity"="community_centre"]', '["amenity"="shelter"]["emergency"="yes"]'],
  hospital: ['["amenity"="hospital"]'],
  clinic: ['["amenity"="clinic"]', '["amenity"="doctors"]'],
  pharmacy: ['["amenity"="pharmacy"]'],
  cooling_centre: ['["amenity"="cooling_centre"]'],
};

/**
 * Build an Overpass QL query for shelters and care kinds around a point.
 * Supported kinds: shelter, hospital, clinic, pharmacy, cooling_centre. Oxygen suppliers
 * and power backup are not reliably mapped in OSM, so they are not queried.
 * @param {{center: import("./geo.js").LatLon, radiusKm: number, kinds: string[]}} q
 */
export function overpassQuery(q) {
  if (!isLatLon(q.center)) throw new RangeError("invalid center");
  const radius = Math.round(Math.min(Math.max(q.radiusKm, 0.5), 25) * 1000);
  const lat = q.center.lat.toFixed(3);
  const lon = q.center.lon.toFixed(3);
  const parts = [];
  for (const kind of q.kinds) {
    const filters = /** @type {Record<string, string[]>} */ (FILTERS)[kind];
    if (!filters) continue;
    for (const f of filters) parts.push(`nwr${f}(around:${radius},${lat},${lon});`);
  }
  if (!parts.length) throw new RangeError("no supported kinds");
  return `[out:json][timeout:20];(${parts.join("")});out center meta 200;`;
}

/**
 * @param {Record<string, string>} tags
 * @returns {string | null} shelter or a care kind
 */
function kindOf(tags) {
  if (tags.amenity === "hospital") return "hospital";
  if (tags.amenity === "clinic" || tags.amenity === "doctors") return "clinic";
  if (tags.amenity === "pharmacy") return "pharmacy";
  if (tags.amenity === "cooling_centre") return "cooling_centre";
  if (tags.emergency === "assembly_point" || tags.social_facility === "shelter" || tags.amenity === "community_centre" || (tags.amenity === "shelter" && tags.emergency === "yes")) return "shelter";
  return null;
}

/**
 * Turn an Overpass JSON response into unverified shelter and care records.
 * @param {unknown} response
 * @returns {{shelters: import("./shelters.js").Shelter[], care: import("./care.js").CareResource[], skipped: number}}
 */
export function normaliseOverpass(response) {
  const r = /** @type {any} */ (response);
  if (r && typeof r.remark === "string" && /runtime error|timed out|out of memory/i.test(r.remark)) {
    throw new Error(`Overpass runtime error: ${r.remark.slice(0, 160)}`);
  }
  const shelters = [];
  const care = [];
  let skipped = 0;
  for (const el of Array.isArray(r?.elements) ? r.elements.slice(0, 2000) : []) {
    const tags = el && typeof el.tags === "object" && el.tags ? el.tags : {};
    const kind = kindOf(tags);
    const lat = el?.lat ?? el?.center?.lat;
    const lon = el?.lon ?? el?.center?.lon;
    if (!kind || !isLatLon({ lat, lon }) || !["node", "way", "relation"].includes(el.type)) { skipped++; continue; }
    const base = {
      id: `osm-${el.type}-${el.id}`,
      name: tags.name || tags["name:en"] || (kind === "shelter" ? "Unnamed community place" : `Unnamed ${kind.replace(/_/g, " ")}`),
      location: { lat, lon },
      address: [tags["addr:housenumber"], tags["addr:street"], tags["addr:city"]].filter(Boolean).join(" ") || null,
      contact: { phone: tags.phone || tags["contact:phone"] || null, url: tags.website || tags["contact:website"] || null },
      lastUpdated: typeof el.timestamp === "string" ? el.timestamp : null,
      publisher: { name: "OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright" },
      source: "osm",
    };
    if (kind === "shelter") {
      const v = validateShelter({
        ...base, status: "unknown", capacity: {}, accessibility: { wheelchair: tags.wheelchair === "yes" ? true : tags.wheelchair === "no" ? false : null },
        power: {}, pets: {}, languages: [],
      });
      if (v.ok) shelters.push(v.shelter); else skipped++;
    } else {
      const v = validateCareResource({ ...base, kind, status: "unknown", hours: tags.opening_hours || null, backupPower: null });
      if (v.ok) care.push(v.resource); else skipped++;
    }
  }
  return { shelters, care, skipped };
}
