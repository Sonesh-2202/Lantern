// GET /api/care?op=find&cell=<geohash>&kinds=<comma list>[&medicalPower=1&maxDistanceKm=]
// GET /api/care?op=get&id=<resource id>
//
// Inside a curated area, the answer comes from data/care.json (DEMO DATA for the showcase areas).
// Outside them, hospitals, clinics, pharmacies and cooling centres come from a live OpenStreetMap
// query (Overpass), labelled unverified. Oxygen suppliers and power backup are not mapped in
// OpenStreetMap, so outside the curated areas they are always listed as missing. Only the cell
// reaches this server.

import { readFileSync } from "node:fs";
import {
  bboxContains, freshness, geohashDecode, isGeohash, matchCare, normaliseOverpass,
  overpassQuery, toCareFacts, validateCareResource,
} from "../lib/index.js";
import { queryOverpass } from "../server-kit/overpass.js";

const USER_AGENT = "lantern-care-desk/0.3 (+https://github.com/Sonesh-2202/Lantern)";
const TIMEOUT_MS = 12000;
const MAX_CHARS = 3_000_000;
const CARE_KINDS = ["hospital", "clinic", "pharmacy", "oxygen_supplier", "power_backup", "cooling_centre"];
const NOT_IN_OSM = ["oxygen_supplier", "power_backup"];
const CACHE_OK = { "Cache-Control": "public, max-age=30", "CDN-Cache-Control": "public, s-maxage=120, stale-while-revalidate=300" };
const CACHE_NONE = { "Cache-Control": "no-store" };

/** @type {{areas: any[], resources: any[], problems: string[]} | null} */
let cachedData = null;

/**
 * Read the curated file and validate each record. Invalid records are dropped and named.
 * Cached in-module when called without an explicit json argument.
 * @param {string} [json]
 */
export function loadData(json) {
  if (json === undefined && cachedData) return cachedData;
  const source = json !== undefined ? json : readFileSync(new URL("../data/care.json", import.meta.url), "utf8");
  const data = JSON.parse(source);
  const resources = [];
  const problems = [];
  for (const raw of data.resources || []) {
    const v = validateCareResource(raw);
    if (v.ok) resources.push(v.resource);
    else problems.push(`${raw && raw.id}: ${v.errors.join("; ")}`);
  }
  const parsed = { areas: data.areas || [], resources, problems };
  if (json === undefined) cachedData = parsed;
  return parsed;
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} query
 */
function overpass(fetchImpl, query) {
  return queryOverpass(fetchImpl, query, { userAgent: USER_AGENT, timeoutMs: TIMEOUT_MS, maxChars: MAX_CHARS });
}

/**
 * Find the nearest care resources of the kinds asked for.
 *
 * :param input: {cell, q, now, fetchImpl, data}.
 * :return: The HTTP answer, with care_facts as the body on success.
 */
export async function buildFind({ cell, q, now = Date.now(), fetchImpl = fetch, data }) {
  if (!isGeohash(cell) || cell.length < 4 || cell.length > 6) {
    return { status: 400, body: { ok: false, reason: "cell must be a geohash of 4 to 6 characters" }, headers: CACHE_NONE };
  }
  const kinds = [...new Set(String(q.kinds || "").split(",").filter((k) => CARE_KINDS.includes(k)))];
  if (!kinds.length) return { status: 400, body: { ok: false, reason: `kinds must name at least one of ${CARE_KINDS.join(", ")}` }, headers: CACHE_NONE };
  const point = geohashDecode(cell);
  const origin = { lat: point.lat, lon: point.lon };
  const maxKm = Number(q.maxDistanceKm);
  const needs = {
    origin,
    kinds,
    medicalPower: q.medicalPower === "1" || q.medicalPower === "true",
    maxDistanceKm: q.maxDistanceKm !== undefined && maxKm >= 1 && maxKm <= 25 ? maxKm : 10,
    perKind: 3,
  };
  const area = data.areas.find((a) => bboxContains(a.bbox, origin));
  let resources;
  let coverage;
  let extraMissing = [];
  if (area) {
    resources = data.resources;
    const demo = resources.some((r) => r.source === "demo");
    coverage = { status: demo ? "demo" : "curated", note: `${area.name}: this desk's own records${demo ? " (DEMO DATA)" : ""}.` };
  } else {
    const osmKinds = kinds.filter((k) => !NOT_IN_OSM.includes(k));
    extraMissing = kinds.filter((k) => NOT_IN_OSM.includes(k));
    resources = [];
    if (osmKinds.length) {
      try {
        const json = await overpass(fetchImpl, overpassQuery({ center: origin, radiusKm: needs.maxDistanceKm, kinds: osmKinds }));
        resources = normaliseOverpass(json).care.filter((r) => osmKinds.includes(r.kind));
      } catch (error) {
        coverage = { status: "none", note: `OpenStreetMap could not be read: ${/** @type {Error} */ (error).message}.` };
      }
    }
    coverage = coverage || { status: "osm", note: "Live OpenStreetMap data (unverified). Capacity, status and backup power are unknown. Oxygen suppliers and power backup are not mapped in OpenStreetMap." };
  }
  const result = matchCare(needs, resources, { now });
  const missingKinds = [...new Set([...result.missingKinds, ...extraMissing])];
  const headers = coverage.status === "none" ? { "Cache-Control": "public, max-age=15", "CDN-Cache-Control": "public, s-maxage=15" } : CACHE_OK;
  return { status: 200, body: toCareFacts({ fetchedAt: now, coverage, byKind: result.byKind, missingKinds }), headers };
}

/**
 * Read one curated resource by id.
 *
 * :param input: {id, now, data}.
 */
export function buildGet({ id, now = Date.now(), data }) {
  const r = data.resources.find((x) => x.id === id);
  if (!r) {
    return {
      status: 404,
      body: { ok: false, reason: "No care resource with that id in this desk's records. Find resources with find_care first." },
      headers: CACHE_NONE,
    };
  }
  const match = {
    resource: r,
    distanceKm: 0,
    freshness: freshness(r.lastUpdated, now),
    flags: r.status === "closed" ? ["Closed"] : [],
    explanation: `Requested by id: ${r.name}.`,
  };
  return {
    status: 200,
    body: toCareFacts({ fetchedAt: now, coverage: { status: "demo", note: "This desk's own record (DEMO DATA)." }, byKind: { [r.kind]: [match] }, missingKinds: [] }),
    headers: CACHE_OK,
  };
}

/**
 * The Vercel Node function.
 * @param {any} req
 * @param {any} res
 */
export default async function handler(req, res) {
  const url = new URL(req.url || "/", "https://desk.invalid");
  const data = loadData();
  let answer;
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
