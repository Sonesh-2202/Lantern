// GET /api/shelters?op=find&cell=<geohash>[&partySize=&wheelchair=&stepFree=&medicalPower=&refrigeration=&pets=&maxDistanceKm=]
// GET /api/shelters?op=get&id=<shelter id>
//
// Inside one of the curated areas, the answer comes from data/shelters.json (DEMO DATA for the
// showcase areas). Outside them, it comes from a live OpenStreetMap query (Overpass), and every
// record is labelled unverified, with capacity, status and backup power unknown. Ground reports
// and holds from the DEMO store change what is shown. Only the cell reaches this server.

import { readFileSync } from "node:fs";
import {
  bboxContains, freshness, geohashDecode, isGeohash, matchShelters, normaliseOverpass,
  overpassQuery, toShelterFacts, validateShelter,
} from "../lib/index.js";
import { holdCount, reportsFor } from "../server/store.js";

// The primary Overpass server is tried first; its public mirror is the second. The primary timed out from the build machine in the Phase 3 live check.
const OVERPASS_ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const USER_AGENT = "lantern-shelter-desk/0.3 (+https://github.com/Sonesh-2202/Lantern)";
const TIMEOUT_MS = 12000;
const MAX_CHARS = 3_000_000;
const CACHE_OK = { "Cache-Control": "public, max-age=30", "CDN-Cache-Control": "public, s-maxage=120, stale-while-revalidate=300" };
const CACHE_NONE = { "Cache-Control": "no-store" };
const REPORT_TEXT = {
  road_blocked: "road blocked nearby",
  flooding_seen: "flooding seen nearby",
  power_out: "power out",
};

/**
 * @typedef {{status: number, body: any, headers: Record<string, string>}} Answer
 */

/**
 * Read the curated file and validate each record. Invalid records are dropped and named.
 * @param {string} [json]
 * @returns {{areas: {id: string, name: string, bbox: number[]}[], shelters: any[], problems: string[]}}
 */
export function loadData(json = readFileSync(new URL("../data/shelters.json", import.meta.url), "utf8")) {
  const data = JSON.parse(json);
  const shelters = [];
  const problems = [];
  for (const raw of data.shelters || []) {
    const v = validateShelter(raw);
    if (v.ok) shelters.push(v.shelter);
    else problems.push(`${raw && raw.id}: ${v.errors.join("; ")}`);
  }
  return { areas: data.areas || [], shelters, problems };
}

/**
 * Apply the DEMO store to one curated shelter: holds reduce the free places; a full or closed
 * report changes the status. Other reports become flags on the match.
 * @param {any} shelter
 * @param {number} now
 * @returns {{shelter: any, notes: string[]}}
 */
export function applyStore(shelter, now) {
  const s = structuredClone(shelter);
  const notes = [];
  const held = holdCount(s.id, now);
  if (s.capacity.available !== null && held > 0) s.capacity.available = Math.max(0, s.capacity.available - held);
  for (const r of reportsFor(s.id, now)) {
    if (r.reportType === "shelter_full") {
      s.status = "full";
      if (s.capacity.available !== null) s.capacity.available = 0;
    } else if (r.reportType === "shelter_closed") {
      s.status = "closed";
    } else {
      notes.push(`DEMO ground report: ${REPORT_TEXT[/** @type {keyof typeof REPORT_TEXT} */ (r.reportType)] || r.reportType}, reported ${new Date(r.at).toISOString()}`);
    }
  }
  return { shelter: s, notes };
}

/**
 * Fetch an Overpass query with a timeout and a size limit.
 * @param {typeof fetch} fetchImpl
 * @param {string} query
 * @returns {Promise<any>}
 */
async function overpass(fetchImpl, query) {
  const failures = [];
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "user-agent": USER_AGENT },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const text = await response.text();
      if (text.length > MAX_CHARS) throw new Error("answer too large");
      if (text.trimStart().startsWith("<")) throw new Error("answered with a web page, not data (the service may be busy)");
      return JSON.parse(text);
    } catch (error) {
      failures.push(`${new URL(endpoint).host}: ${/** @type {Error} */ (error).message}`);
    }
  }
  throw new Error(failures.join("; "));
}

/**
 * Parse a request's needs into shelter constraints. Absent values stay absent.
 * @param {Record<string, string | undefined>} q
 * @param {{lat: number, lon: number}} origin
 * @param {number} originUncertaintyKm
 */
export function constraintsFrom(q, origin, originUncertaintyKm) {
  const flag = (k) => (q[k] === undefined ? undefined : q[k] === "1" || q[k] === "true");
  const int = (k, min, max, fallback) => {
    const n = Number(q[k]);
    return q[k] !== undefined && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  const km = Number(q.maxDistanceKm);
  const c = {
    origin,
    partySize: int("partySize", 1, 50, 1),
    maxDistanceKm: q.maxDistanceKm !== undefined && km >= 1 && km <= 25 ? km : 10,
    originUncertaintyKm,
  };
  const wheelchair = flag("wheelchair");
  const stepFree = flag("stepFree");
  const medicalPower = flag("medicalPower");
  const refrigeration = flag("refrigeration");
  if (wheelchair !== undefined) c.wheelchair = wheelchair;
  if (stepFree !== undefined) c.stepFree = stepFree;
  if (medicalPower !== undefined) c.medicalPower = medicalPower;
  if (refrigeration !== undefined) c.refrigeration = refrigeration;
  if (q.pets !== undefined) c.pets = int("pets", 0, 50, 0);
  return c;
}

/**
 * Find shelters near a cell.
 *
 * :param input: {cell, q (the request's parameters), now, fetchImpl, data}.
 * :return: The HTTP answer, with shelter_facts as the body on success.
 */
export async function buildFind({ cell, q, now = Date.now(), fetchImpl = fetch, data }) {
  if (!isGeohash(cell) || cell.length < 4 || cell.length > 6) {
    return { status: 400, body: { ok: false, reason: "cell must be a geohash of 4 to 6 characters" }, headers: CACHE_NONE };
  }
  const point = geohashDecode(cell);
  const origin = { lat: point.lat, lon: point.lon };
  const constraints = constraintsFrom(q, origin, point.halfDiagonalKm);
  const area = data.areas.find((a) => bboxContains(a.bbox, origin));
  /** @type {Map<string, string[]>} */
  const notes = new Map();
  let shelters;
  let coverage;
  if (area) {
    shelters = data.shelters.map((s) => {
      const applied = applyStore(s, now);
      notes.set(s.id, applied.notes);
      return applied.shelter;
    });
    const demo = shelters.some((s) => s.source === "demo");
    coverage = { status: demo ? "demo" : "curated", note: `${area.name}: this desk's own records${demo ? " (DEMO DATA)" : ""}.` };
  } else {
    try {
      const json = await overpass(fetchImpl, overpassQuery({ center: origin, radiusKm: constraints.maxDistanceKm, kinds: ["shelter"] }));
      shelters = normaliseOverpass(json).shelters;
      coverage = { status: "osm", note: "Live OpenStreetMap data (unverified). Capacity, status and backup power are unknown." };
    } catch (error) {
      shelters = [];
      coverage = { status: "none", note: `OpenStreetMap could not be read: ${/** @type {Error} */ (error).message}. No shelter data for this area.` };
    }
  }
  const { matches } = matchShelters(constraints, shelters, { now, limit: 10 });
  for (const m of matches) {
    const extra = notes.get(m.shelter.id);
    if (extra && extra.length) m.flags = [...m.flags, ...extra];
  }
  const facts = toShelterFacts({ fetchedAt: now, coverage, matches });
  return { status: 200, body: facts, headers: CACHE_OK };
}

/**
 * Read one curated shelter by id. OpenStreetMap places are not fetched by id.
 *
 * :param input: {id, now, data}.
 * :return: The HTTP answer.
 */
export function buildGet({ id, now = Date.now(), data }) {
  const raw = data.shelters.find((s) => s.id === id);
  if (!raw) {
    return {
      status: 404,
      body: { ok: false, reason: "No shelter with that id in this desk's records. Find shelters with find_shelters first; OpenStreetMap places come only from a search." },
      headers: CACHE_NONE,
    };
  }
  const { shelter, notes } = applyStore(raw, now);
  const flags = shelter.status === "closed" ? ["Closed"] : [];
  const match = {
    shelter,
    distanceKm: 0,
    freshness: freshness(shelter.lastUpdated, now),
    flags: [...flags, ...notes],
    unknowns: [],
    explanation: `Requested by id: ${shelter.name}.`,
  };
  return { status: 200, body: toShelterFacts({ fetchedAt: now, coverage: { status: "demo", note: "This desk's own record (DEMO DATA)." }, matches: [match] }), headers: CACHE_OK };
}

/**
 * The Vercel Node function.
 * @param {any} req
 * @param {any} res
 */
export default async function handler(req, res) {
  let answer;
  const url = new URL(req.url || "/", "https://desk.invalid");
  const data = loadData();
  if (req.method !== "GET" && req.method !== "HEAD") {
    answer = { status: 405, body: { ok: false, reason: "GET only" }, headers: { Allow: "GET, HEAD" } };
  } else if (url.searchParams.get("op") === "get") {
    answer = buildGet({ id: url.searchParams.get("id") || "", data });
  } else if (url.searchParams.get("op") === "find") {
    /** @type {Record<string, string | undefined>} */
    const q = Object.fromEntries(url.searchParams.entries());
    answer = await buildFind({ cell: q.cell || "", q, data });
  } else {
    answer = { status: 400, body: { ok: false, reason: "op must be find or get" }, headers: CACHE_NONE };
  }
  res.statusCode = answer.status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Public read: the hub page calls this desk directly in deterministic mode. No key, no cookies.
  res.setHeader("Access-Control-Allow-Origin", "*");
  for (const [name, value] of Object.entries(answer.headers)) res.setHeader(name, value);
  res.end(JSON.stringify(answer.body));
}
