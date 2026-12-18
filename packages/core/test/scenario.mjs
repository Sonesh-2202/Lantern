// Shared scenario data for plan, watch, dispatch and injection tests (synthetic).
import {
  parseCap, makeDemoAlert, alertsForPoint, verifyAuthority, parseAlertingRegister, floodOutlook,
  validateShelter, matchShelters, validateCareResource, matchCare, normaliseOverpass,
  toHazardFacts, toShelterFacts, toCareFacts, readHazardFacts, readShelterFacts, readCareFacts,
  geohashEncode, geohashDecode,
} from "../src/index.js";
import { fixture, fixtureJson, CHENNAI } from "./helpers.mjs";

export const NOW = Date.parse("2026-12-18T12:00:00Z");
const hoursAgo = (/** @type {number} */ h) => new Date(NOW - h * 3_600_000).toISOString();
/** @param {number} dLat @param {number} dLon */
const near = (dLat, dLon) => ({ lat: CHENNAI.lat + dLat, lon: CHENNAI.lon + dLon });

const PUBLISHER = { name: "Ward 12 Relief Committee (DEMO DATA)" };
export const RAW_SHELTERS = [
  { id: "riverside-school", name: "Riverside School", location: near(0.008, 0.004), status: "open", capacity: { total: 200, available: 40 }, accessibility: { wheelchair: true }, power: { mains: true, generator: true }, medicalBay: true, refrigeration: true, pets: { allowed: true }, languages: ["ta", "en"], lastUpdated: hoursAgo(2), publisher: PUBLISHER, source: "community" },
  { id: "temple-hall", name: "Temple Hall", location: near(-0.01, 0.01), status: "open", capacity: { available: 15 }, accessibility: { wheelchair: null }, power: { mains: true, generator: false }, pets: { allowed: false }, languages: ["ta"], lastUpdated: hoursAgo(30), publisher: PUBLISHER, source: "community" },
  { id: "closed-hall", name: "Closed Hall", location: near(0.001, 0.001), status: "closed", capacity: {}, accessibility: {}, power: {}, pets: {}, lastUpdated: hoursAgo(1), publisher: PUBLISHER, source: "community" },
  { id: "stairs-centre", name: "Stairs Only Centre", location: near(0.002, 0.0), status: "open", capacity: { available: 50 }, accessibility: { wheelchair: false }, power: { generator: true }, pets: {}, lastUpdated: hoursAgo(1), publisher: PUBLISHER, source: "community" },
  { id: "dark-hall", name: "No Power Hall", location: near(0.003, 0.0), status: "open", capacity: { available: 50 }, accessibility: { wheelchair: true }, power: { mains: false, generator: false }, pets: {}, lastUpdated: hoursAgo(1), publisher: PUBLISHER, source: "community" },
  { id: "far-away", name: "Far Away Camp", location: near(0.8, 0.0), status: "open", capacity: {}, accessibility: { wheelchair: true }, power: { generator: true }, pets: {}, lastUpdated: hoursAgo(1), publisher: PUBLISHER, source: "community" },
  { id: "tiny-hall", name: "Tiny Hall", location: near(0.004, 0.0), status: "open", capacity: { available: 2 }, accessibility: { wheelchair: true }, power: { generator: true }, pets: {}, lastUpdated: hoursAgo(1), publisher: PUBLISHER, source: "community" },
];
export const RAW_CARE = [
  { id: "gh-1", name: "Government General Hospital", kind: "hospital", location: near(0.01, 0.0), status: "open", backupPower: true, lastUpdated: hoursAgo(3), publisher: { name: "Care Desk (DEMO DATA)" }, source: "demo", contact: { phone: "+91 44 2530 5000" } },
  { id: "gh-closed", name: "Closed Clinic", kind: "hospital", location: near(0.001, 0.0), status: "closed", lastUpdated: hoursAgo(3), publisher: { name: "Care Desk (DEMO DATA)" }, source: "demo" },
  { id: "pb-1", name: "Ward 12 Power Point", kind: "power_backup", location: near(0.005, 0.002), status: "open", backupPower: true, lastUpdated: hoursAgo(5), publisher: { name: "Care Desk (DEMO DATA)" }, source: "demo", contact: { phone: "+91 44 0000 1111" } },
  { id: "ph-1", name: "Night Pharmacy", kind: "pharmacy", location: near(-0.003, 0.0), status: "open", lastUpdated: hoursAgo(40), publisher: { name: "Care Desk (DEMO DATA)" }, source: "demo" },
];

export const shelters = () => RAW_SHELTERS.map((s) => { const v = validateShelter(s); if (!v.ok) throw new Error(v.errors.join()); return v.shelter; });
export const careResources = () => RAW_CARE.map((c) => { const v = validateCareResource(c); if (!v.ok) throw new Error(v.errors.join()); return v.resource; });

export const register = () => { const r = parseAlertingRegister(fixture("wmo-register.rss.xml")); if (!r.ok) throw new Error("register"); return r.authorities; };

/** Desk-side hazard facts for the household's area cell, then read back as the hub would. */
export function hazardFacts({ demo = true, extraAlerts = /** @type {any[]} */ ([]), coverage = /** @type {any} */ (null), errors = /** @type {any[]} */ ([]) } = {}) {
  const cell = geohashEncode(13.08271, 80.27073, 5);
  const center = geohashDecode(cell);
  const alerts = [...extraAlerts];
  if (demo) alerts.push(makeDemoAlert({ point: center, now: NOW - 10 * 60_000 }));
  const reg = register();
  const applicable = alertsForPoint(alerts, center, { now: NOW, includeDemo: true }).map((x) => ({ ...x, verification: verifyAuthority(x.alert, reg) }));
  const facts = toHazardFacts({
    cell, fetchedAt: NOW - 5 * 60_000,
    coverage: coverage || { status: "cap", note: null, feeds: [{ id: "in-sachet", authority: "National Disaster Management Authority of India (SACHET)" }] },
    alerts: applicable, flood: floodOutlook(fixtureJson("open-meteo-flood-null.json")), quakes: [], errors,
  });
  const read = readHazardFacts(JSON.parse(JSON.stringify(facts)));
  if (!read.ok) throw new Error(read.problems.join());
  return read;
}

export function shelterFacts(constraints = {}) {
  const cell = geohashEncode(13.08271, 80.27073, 5);
  const c = geohashDecode(cell);
  const osm = normaliseOverpass(fixtureJson("overpass.json")).shelters;
  const { matches } = matchShelters({ origin: { lat: c.lat, lon: c.lon }, originUncertaintyKm: c.halfDiagonalKm, partySize: 3, wheelchair: true, medicalPower: true, refrigeration: true, pets: 1, languages: ["ta", "en"], vehicle: false, mobility: "wheelchair", ...constraints }, [...shelters(), ...osm], { now: NOW });
  const read = readShelterFacts(JSON.parse(JSON.stringify(toShelterFacts({ fetchedAt: NOW - 60_000, matches }))));
  if (!read.ok) throw new Error(read.problems.join());
  return read;
}

export function careFacts() {
  const cell = geohashEncode(13.08271, 80.27073, 5);
  const c = geohashDecode(cell);
  const result = matchCare({ origin: { lat: c.lat, lon: c.lon }, kinds: ["hospital", "pharmacy", "power_backup"], medicalPower: true }, careResources(), { now: NOW });
  const read = readCareFacts(JSON.parse(JSON.stringify(toCareFacts({ fetchedAt: NOW - 60_000, ...result }))));
  if (!read.ok) throw new Error(read.problems.join());
  return read;
}

export function injectionAlert() {
  const r = parseCap(fixture("injection.cap.xml"), { feedUrl: "https://api.weather.gov/alerts/active?point=13.08,80.27" });
  if (!r.ok) throw new Error(r.errors.join());
  // Move its polygon onto the Chennai test cell so it applies there.
  const c = geohashDecode(geohashEncode(13.08271, 80.27073, 5));
  const ring = /** @type {[number, number][]} */ ([[c.lat - 0.2, c.lon - 0.2], [c.lat + 0.2, c.lon - 0.2], [c.lat + 0.2, c.lon + 0.2], [c.lat - 0.2, c.lon + 0.2], [c.lat - 0.2, c.lon - 0.2]]);
  const info = { ...r.alert.primary, effective: new Date(NOW - 3_600_000).toISOString(), areas: [{ description: "test", polygons: [ring], circles: [], geocodes: [] }] };
  return { ...r.alert, sent: new Date(NOW - 3_600_000).toISOString(), infos: [info], primary: info };
}
