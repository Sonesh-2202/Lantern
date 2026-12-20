// facts.js: the structured facts desks send back upstream as sly_data (hazard_facts,
// shelter_facts, care_facts). Desks build them with the to* functions; the hub reads
// them with the read* functions, which treat every value as untrusted: unknown keys are
// dropped, enums and numbers are checked, every string is cleaned, and text that looks
// like an instruction is flagged. plan.js only ever sees the output of read*.

import { sanitizeDeep, cleanText, safeId, safeUrl, detectInjection } from "./sanitize.js";
import { toIso, freshness } from "./freshness.js";
import { isLatLon, isGeohash } from "./geo.js";
import { SEVERITIES, URGENCIES, CERTAINTIES } from "./cap.js";
import { CARE_KINDS } from "./disclosure.js";
import { DEMO_LABEL } from "./demo.js";
import { verifyAuthority } from "./hazard.js";
import { DRILL_LABEL, DRILL_SCENARIOS } from "./drill.js";
import { OSM_ATTRIBUTION } from "./osm.js";

export const FACTS_VERSION = 1;
// Where a desk's data came from: curated records, live OpenStreetMap, demo data, or none.
// Read as an enum, so a desk cannot claim more than one of them.
const COVERAGE_STATUSES = ["curated", "osm", "demo", "none"];
/**
 * @param {any} v
 * @returns {{status: string, note: string | null}}
 */
function coverageOf(v) {
  return { status: oneOf(v && v.status, COVERAGE_STATUSES, "none"), note: v && v.note ? cleanText(v.note, { maxLength: 400, multiline: false }) : null };
}

const MAX_ALERTS = 50;
const MAX_MATCHES = 20;
const MAX_QUAKES = 20;

/**
 * The OpenStreetMap credit a facts object must carry. It is derived from the records and the
 * coverage here, not taken from the desk, so a desk cannot drop it.
 * @param {{source?: string}[]} matches
 * @param {{status?: string} | null | undefined} coverage
 * @returns {string | null}
 */
function osmAttribution(matches, coverage) {
  const usesOsm = matches.some((m) => m && m.source === "osm") || (coverage && coverage.status === "osm");
  return usesOsm ? OSM_ATTRIBUTION : null;
}

/**
 * @typedef {{path: string, flags: string[]}} InjectionFlag
 * @typedef {{ok: true, facts: any, problems: string[], injectionFlags: InjectionFlag[]} | {ok: false, problems: string[]}} ReadResult
 */

// ---------- builders (desk side) ----------

/**
 * @param {{cell: string, fetchedAt: number | string, coverage: {status: "cap" | "none", note: string | null, feeds: {id: string, authority: string}[]},
 *   alerts: {alert: import("./cap.js").Alert, status: string, locationMatch: string}[],
 *   flood: import("./hazard.js").FloodOutlook | null, quakes: import("./hazard.js").Quake[], errors?: {source: string, message: string}[]}} input
 */
export function toHazardFacts(input) {
  return {
    v: FACTS_VERSION,
    cell: input.cell,
    fetchedAt: toIso(input.fetchedAt),
    coverage: input.coverage,
    alerts: input.alerts.slice(0, MAX_ALERTS).map(({ alert, status, locationMatch }) => ({
      id: alert.id,
      event: alert.primary.event,
      headline: alert.primary.headline,
      instruction: alert.primary.instruction,
      description: cleanText(alert.primary.description, { maxLength: 600 }),
      severity: alert.severity,
      urgency: alert.primary.urgency,
      certainty: alert.primary.certainty,
      status, locationMatch,
      effective: alert.primary.effective, onset: alert.primary.onset, expires: alert.primary.expires, sent: alert.sent,
      senderName: alert.primary.senderName || alert.sender,
      // The claims the hub checks against the WMO register. No "verified" verdict travels:
      // the hub makes its own.
      feedUrl: alert.source.feedUrl || null,
      sender: alert.sender || null,
      demo: alert.demo,
      web: alert.primary.web,
      language: alert.primary.language,
    })),
    flood: input.flood ? { status: input.flood.status, level: input.flood.level, label: input.flood.label, unit: input.flood.unit, peak: input.flood.peak, notes: input.flood.notes, gridPoint: input.flood.gridPoint } : null,
    quakes: input.quakes.slice(0, MAX_QUAKES),
    errors: (input.errors || []).slice(0, 20),
  };
}

/**
 * @param {{fetchedAt: number | string, coverage?: {status: "curated" | "osm" | "demo" | "none", note: string | null}, matches: import("./shelters.js").ShelterMatch[]}} input
 */
export function toShelterFacts(input) {
  const shown = input.matches.slice(0, MAX_MATCHES);
  return {
    v: FACTS_VERSION,
    fetchedAt: toIso(input.fetchedAt),
    coverage: coverageOf(input.coverage),
    attribution: osmAttribution(shown.map((m) => ({ source: m.shelter.source })), input.coverage),
    matches: shown.map((m) => ({
      id: m.shelter.id, name: m.shelter.name, location: m.shelter.location, distanceKm: m.distanceKm,
      status: m.shelter.status, availablePlaces: m.shelter.capacity.available,
      wheelchair: m.shelter.accessibility.wheelchair, power: m.shelter.power, medicalBay: m.shelter.medicalBay,
      petsAllowed: m.shelter.pets.allowed, languages: m.shelter.languages,
      lastUpdated: m.shelter.lastUpdated, freshness: m.freshness.status, ageHours: m.freshness.ageHours,
      flags: m.flags, unknowns: m.unknowns, explanation: m.explanation,
      source: m.shelter.source, publisher: m.shelter.publisher.name, phone: m.shelter.contact.phone,
    })),
  };
}

/**
 * @param {{fetchedAt: number | string, coverage?: {status: "curated" | "osm" | "demo" | "none", note: string | null}, byKind: Record<string, import("./care.js").CareMatch[]>, missingKinds: string[]}} input
 */
export function toCareFacts(input) {
  const matches = [];
  for (const list of Object.values(input.byKind)) for (const m of list) {
    matches.push({
      id: m.resource.id, name: m.resource.name, kind: m.resource.kind, location: m.resource.location, distanceKm: m.distanceKm,
      status: m.resource.status, hours: m.resource.hours, backupPower: m.resource.backupPower,
      lastUpdated: m.resource.lastUpdated, freshness: m.freshness.status, ageHours: m.freshness.ageHours,
      flags: m.flags, explanation: m.explanation, source: m.resource.source, publisher: m.resource.publisher.name, phone: m.resource.contact.phone,
    });
  }
  const shown = matches.slice(0, MAX_MATCHES);
  return { v: FACTS_VERSION, fetchedAt: toIso(input.fetchedAt), coverage: coverageOf(input.coverage), matches: shown, missingKinds: input.missingKinds, attribution: osmAttribution(matches, input.coverage) };
}

// ---------- readers (hub side, untrusted input) ----------

/**
 * @param {unknown} v
 * @param {readonly string[]} allowed
 * @param {string} fallback
 */
const oneOf = (v, allowed, fallback) => (typeof v === "string" && allowed.includes(v) ? v : fallback);
/** @param {unknown} v */
const tri = (v) => (v === true ? true : v === false ? false : null);
/**
 * @param {unknown} v
 * @param {number} min
 * @param {number} max
 */
const num = (v, min, max) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);
/**
 * @param {unknown} v
 * @param {number} max
 * @param {boolean} [multiline]
 */
const text = (v, max, multiline = false) => cleanText(v, { maxLength: max, multiline });

/**
 * @param {Record<string, string>} strings
 * @param {string} path
 * @param {InjectionFlag[]} sink
 */
function flagStrings(strings, path, sink) {
  const flagged = [];
  for (const [k, v] of Object.entries(strings)) {
    const flags = detectInjection(v);
    if (flags.length) { sink.push({ path: `${path}.${k}`, flags }); flagged.push(k); }
  }
  return flagged;
}

/**
 * Replace a place name that looks like instructions to software.
 * @param {Record<string, string>} strings
 * @param {string[]} flagged
 * @param {string} id
 */
function withholdPlaceText(strings, flagged, id) {
  if (flagged.includes("name")) strings.name = `Place ${id} (name withheld: it looked like instructions to software)`;
  if (flagged.includes("explanation")) strings.explanation = "";
  if (flagged.includes("publisher")) strings.publisher = "Unknown publisher";
  if (flagged.includes("hours")) strings.hours = "";
}

/**
 * Read hazard_facts from a desk. Any "verified" claim the desk made is ignored: each alert
 * is checked against the WMO register the hub bundles (hazard.js, verifyAuthority). Without
 * a register, every alert stays unverified. Drill facts are refused unless allowDrill is set.
 * @param {unknown} input
 * @param {{register?: import("./hazard.js").Authority[], allowDrill?: boolean}} [options]
 * @returns {ReadResult}
 */
export function readHazardFacts(input, options = {}) {
  const raw = /** @type {any} */ (sanitizeDeep(input, { maxString: 4000 }));
  if (!raw || raw.v !== FACTS_VERSION) return { ok: false, problems: ["hazard_facts missing or wrong version"] };
  const problems = [];
  /** @type {InjectionFlag[]} */
  const injectionFlags = [];
  const fetchedAt = toIso(raw.fetchedAt);
  if (!fetchedAt) problems.push("fetchedAt missing: data age unknown");
  // Drill data carries the DRILL marker on the facts and on each alert. Any marker makes the
  // whole object drill data. It is refused unless drill mode is on, and it never mixes with
  // live alerts: a drill alert without the facts-level marker is refused outright.
  const hasDrillObj = raw.drill !== null && raw.drill !== undefined;
  const drillMarked = hasDrillObj && typeof raw.drill === "object" && raw.drill.label === DRILL_LABEL;
  const alertList = Array.isArray(raw.alerts) ? raw.alerts : [];
  const alertDrillMarked = alertList.some((/** @type {any} */ a) => !!a && a.drill === true);
  if ((drillMarked || alertDrillMarked || hasDrillObj) && !options.allowDrill) return { ok: false, problems: ["drill data refused: drill mode is off"] };
  if (hasDrillObj && !drillMarked) return { ok: false, problems: ["malformed drill marker, refused"] };
  if (alertDrillMarked && !drillMarked) return { ok: false, problems: ["drill alert without the DRILL marker, refused"] };
  if (drillMarked && alertList.some((/** @type {any} */ a) => !!a && a.drill === false)) {
    return { ok: false, problems: ["live alert mixed into drill facts, refused"] };
  }
  /** @type {{label: "DRILL", scenario: string, title: string, note: string} | null} */
  const drill = drillMarked
    ? { label: DRILL_LABEL, scenario: oneOf(raw.drill.scenario, DRILL_SCENARIOS, "unknown"), title: text(raw.drill.title, 80), note: "Practice data only. Not a real warning." }
    : null;
  const alerts = [];
  for (const [i, a] of (Array.isArray(raw.alerts) ? raw.alerts : []).slice(0, MAX_ALERTS).entries()) {
    const id = text(a?.id, 300);
    if (!id) { problems.push(`alert ${i}: no id, dropped`); continue; }
    const demo = a.demo === true;
    const isDrill = drillMarked;
    const strings = { event: text(a.event, 160), headline: text(a.headline, 400), instruction: text(a.instruction, 2000, true), description: text(a.description, 600, true), senderName: text(a.senderName, 200) };
    const flagged = flagStrings(strings, `alerts[${i}]`, injectionFlags);
    // Text that looks like instructions to software is withheld, never repeated.
    if (flagged.includes("event")) strings.event = "Alert (wording withheld)";
    if (flagged.includes("headline")) strings.headline = "";
    if (flagged.includes("description")) strings.description = "";
    if (flagged.includes("senderName")) strings.senderName = "Unknown sender";
    const instructionWithheld = flagged.includes("instruction");
    if (instructionWithheld) strings.instruction = "";
    if (demo && !strings.event.startsWith(DEMO_LABEL)) strings.event = `${DEMO_LABEL}: ${strings.event}`;
    if (demo && strings.headline && !strings.headline.startsWith(DEMO_LABEL)) strings.headline = `${DEMO_LABEL}: ${strings.headline}`;
    if (isDrill && !strings.event.startsWith(`${DRILL_LABEL}: `)) strings.event = `${DRILL_LABEL}: ${strings.event}`;
    if (isDrill && strings.headline && !strings.headline.startsWith(`${DRILL_LABEL}: `)) strings.headline = `${DRILL_LABEL}: ${strings.headline}`;
    // The hub's own check. The desk's claimed feed URL and sender are the inputs; the
    // register decides. Demo and drill alerts come from no feed, so they are never verified.
    const verification = options.register && !demo && !isDrill
      ? verifyAuthority(/** @type {any} */ ({ id, sender: text(a.sender, 200), source: { feedUrl: safeUrl(a.feedUrl) } }), options.register)
      : null;
    alerts.push({
      id, ...strings, instructionWithheld, flagged,
      severity: oneOf(a.severity, SEVERITIES, "Unknown"),
      urgency: oneOf(a.urgency, URGENCIES, "Unknown"),
      certainty: oneOf(a.certainty, CERTAINTIES, "Unknown"),
      status: oneOf(a.status, ["active", "upcoming"], "active"),
      locationMatch: oneOf(a.locationMatch, ["inside", "region"], "region"),
      effective: toIso(a.effective), onset: toIso(a.onset), expires: toIso(a.expires), sent: toIso(a.sent),
      authority: verification && verification.authority ? { name: verification.authority.name, oid: verification.authority.oid } : null,
      verified: verification !== null && verification.status === "verified",
      verificationBasis: verification ? verification.basis : "none",
      verificationNote: verification ? verification.note : isDrill ? "DRILL fixture. Not issued by any authority." : demo ? "DEMO DATA. Not issued by any authority." : "Not checked against the WMO register.",
      demo,
      drill: isDrill,
      web: safeUrl(a.web),
      language: text(a.language, 20) || "und",
    });
  }
  const f = raw.flood;
  const flood = f && typeof f === "object" ? {
    status: oneOf(f.status, ["ok", "unknown"], "unknown"),
    level: oneOf(f.level, ["normal", "elevated", "high", "unknown"], "unknown"),
    label: drillMarked ? "DRILL fixture, not a river measurement" : "Model estimate (GloFAS via Open-Meteo), not a measurement",
    unit: "m³/s",
    peak: f.peak && num(f.peak.discharge, 0, 1e7) !== null ? { date: text(f.peak.date, 10), discharge: num(f.peak.discharge, 0, 1e7), ratio: num(f.peak.ratio, 0, 1e4) } : null,
    notes: (Array.isArray(f.notes) ? f.notes : []).slice(0, 5).map((/** @type {unknown} */ n, /** @type {number} */ idx) => {
      const s = text(n, 200);
      const flags = detectInjection(s);
      if (flags.length) { injectionFlags.push({ path: `flood.notes[${idx}]`, flags }); return "(note withheld)"; }
      return s;
    }),
    gridPoint: isLatLon(f.gridPoint) ? { lat: f.gridPoint.lat, lon: f.gridPoint.lon } : null,
  } : null;
  const quakes = [];
  for (const q of (Array.isArray(raw.quakes) ? raw.quakes : []).slice(0, MAX_QUAKES)) {
    const magnitude = num(q?.magnitude, -2, 10);
    const time = toIso(q?.time);
    if (magnitude === null || !time) { problems.push("a quake without magnitude or time was dropped"); continue; }
    quakes.push({ id: text(q.id, 40), magnitude, place: text(q.place, 200), time, distanceKm: num(q.distanceKm, 0, 20040), depthKm: num(q.depthKm, -10, 800), tsunamiFlag: q.tsunamiFlag === true, alertLevel: oneOf(q.alertLevel, ["green", "yellow", "orange", "red"], "") || null, url: safeUrl(q.url) });
  }
  const cov = raw.coverage || {};
  const coverage = {
    status: oneOf(cov.status, ["cap", "none"], "none"),
    note: cov.note ? text(cov.note, 400) : null,
    feeds: (Array.isArray(cov.feeds) ? cov.feeds : []).slice(0, 10).map((/** @type {any} */ x) => ({ id: safeId(x?.id) || "unknown", authority: text(x?.authority, 200) })),
  };
  const errors = (Array.isArray(raw.errors) ? raw.errors : []).slice(0, 20).map((/** @type {any} */ e) => ({ source: text(e?.source, 60), message: text(e?.message, 300) }));
  return { ok: true, problems, injectionFlags, facts: { v: 1, cell: isGeohash(raw.cell) ? raw.cell : null, fetchedAt, coverage, alerts, flood, quakes, errors, drill } };
}

/**
 * Read shelter_facts from a desk.
 * @param {unknown} input
 * @param {{now?: number}} [options]
 * @returns {ReadResult}
 */
export function readShelterFacts(input, options = {}) {
  const raw = /** @type {any} */ (sanitizeDeep(input));
  if (!raw || raw.v !== FACTS_VERSION) return { ok: false, problems: ["shelter_facts missing or wrong version"] };
  const problems = [];
  /** @type {InjectionFlag[]} */
  const injectionFlags = [];
  const cov = coverageOf(raw.coverage);
  if (cov.note) {
    const cf = detectInjection(cov.note);
    if (cf.length) { injectionFlags.push({ path: "coverage.note", flags: cf }); cov.note = null; }
  }
  const refNow = Number.isFinite(options.now) ? /** @type {number} */ (options.now) : null;
  const matches = [];
  for (const [i, m] of (Array.isArray(raw.matches) ? raw.matches : []).slice(0, MAX_MATCHES).entries()) {
    const id = safeId(m?.id);
    const name = text(m?.name, 120);
    if (!id || !name || !isLatLon(m.location)) { problems.push(`shelter ${i}: missing id, name or location, dropped`); continue; }
    const strings = { name, explanation: text(m.explanation, 600, true), publisher: text(m.publisher, 120) };
    withholdPlaceText(strings, flagStrings(strings, `matches[${i}]`, injectionFlags), id);
    const lastUpdated = toIso(m.lastUpdated);
    const age = lastUpdated && refNow !== null ? freshness(lastUpdated, refNow) : null;
    const rawFlags = (Array.isArray(m.flags) ? m.flags : []).slice(0, 10).map((/** @type {unknown} */ x) => text(x, 120));
    const safeFlags = rawFlags.filter((fl, fi) => {
      const df = detectInjection(fl);
      if (df.length) { injectionFlags.push({ path: `matches[${i}].flags[${fi}]`, flags: df }); return false; }
      return true;
    });
    const rawUnknowns = (Array.isArray(m.unknowns) ? m.unknowns : []).slice(0, 10).map((/** @type {unknown} */ x) => text(x, 80));
    const safeUnknowns = rawUnknowns.filter((uk, ui) => {
      const df = detectInjection(uk);
      if (df.length) { injectionFlags.push({ path: `matches[${i}].unknowns[${ui}]`, flags: df }); return false; }
      return true;
    });
    let phone = m.phone ? text(m.phone, 30) : null;
    if (phone && detectInjection(phone).length) { injectionFlags.push({ path: `matches[${i}].phone`, flags: detectInjection(phone) }); phone = null; }
    matches.push({
      id, ...strings,
      location: { lat: m.location.lat, lon: m.location.lon },
      distanceKm: num(m.distanceKm, 0, 20040),
      status: oneOf(m.status, ["open", "full", "closed", "unknown"], "unknown"),
      availablePlaces: num(m.availablePlaces, 0, 100000),
      wheelchair: tri(m.wheelchair),
      power: { mains: tri(m.power?.mains), generator: tri(m.power?.generator) },
      medicalBay: tri(m.medicalBay),
      petsAllowed: tri(m.petsAllowed),
      languages: (Array.isArray(m.languages) ? m.languages : []).filter((/** @type {unknown} */ l) => typeof l === "string" && /^[a-z]{2,3}$/.test(l)).slice(0, 10),
      lastUpdated,
      freshness: age ? age.status : oneOf(m.freshness, ["fresh", "stale", "very_stale", "unknown"], "unknown"),
      ageHours: age ? age.ageHours : num(m.ageHours, 0, 1e6),
      flags: safeFlags,
      unknowns: safeUnknowns,
      source: oneOf(m.source, ["community", "osm", "demo"], "osm"),
      phone,
    });
  }
  return { ok: true, problems, injectionFlags, facts: { v: 1, fetchedAt: toIso(raw.fetchedAt), coverage: cov, matches, attribution: osmAttribution(matches, raw.coverage) } };
}

/**
 * Read care_facts from a desk.
 * @param {unknown} input
 * @param {{now?: number}} [options]
 * @returns {ReadResult}
 */
export function readCareFacts(input, options = {}) {
  const raw = /** @type {any} */ (sanitizeDeep(input));
  if (!raw || raw.v !== FACTS_VERSION) return { ok: false, problems: ["care_facts missing or wrong version"] };
  const problems = [];
  /** @type {InjectionFlag[]} */
  const injectionFlags = [];
  const cov = coverageOf(raw.coverage);
  if (cov.note) {
    const cf = detectInjection(cov.note);
    if (cf.length) { injectionFlags.push({ path: "coverage.note", flags: cf }); cov.note = null; }
  }
  const refNow = Number.isFinite(options.now) ? /** @type {number} */ (options.now) : null;
  const matches = [];
  for (const [i, m] of (Array.isArray(raw.matches) ? raw.matches : []).slice(0, MAX_MATCHES).entries()) {
    const id = safeId(m?.id);
    const name = text(m?.name, 120);
    if (!id || !name || !isLatLon(m.location) || !CARE_KINDS.includes(m.kind)) { problems.push(`care ${i}: missing id, name, kind or location, dropped`); continue; }
    const strings = { name, explanation: text(m.explanation, 600, true), publisher: text(m.publisher, 120), hours: m.hours ? text(m.hours, 120) : "" };
    withholdPlaceText(strings, flagStrings(strings, `matches[${i}]`, injectionFlags), id);
    const lastUpdated = toIso(m.lastUpdated);
    const age = lastUpdated && refNow !== null ? freshness(lastUpdated, refNow) : null;
    const rawFlags = (Array.isArray(m.flags) ? m.flags : []).slice(0, 10).map((/** @type {unknown} */ x) => text(x, 120));
    const safeFlags = rawFlags.filter((fl, fi) => {
      const df = detectInjection(fl);
      if (df.length) { injectionFlags.push({ path: `matches[${i}].flags[${fi}]`, flags: df }); return false; }
      return true;
    });
    let phone = m.phone ? text(m.phone, 30) : null;
    if (phone && detectInjection(phone).length) { injectionFlags.push({ path: `matches[${i}].phone`, flags: detectInjection(phone) }); phone = null; }
    matches.push({
      id, ...strings, kind: m.kind,
      location: { lat: m.location.lat, lon: m.location.lon },
      distanceKm: num(m.distanceKm, 0, 20040),
      status: oneOf(m.status, ["open", "closed", "limited", "unknown"], "unknown"),
      backupPower: tri(m.backupPower),
      lastUpdated,
      freshness: age ? age.status : oneOf(m.freshness, ["fresh", "stale", "very_stale", "unknown"], "unknown"),
      ageHours: age ? age.ageHours : num(m.ageHours, 0, 1e6),
      flags: safeFlags,
      source: oneOf(m.source, ["community", "osm", "demo"], "osm"),
      phone,
    });
  }
  const missingKinds = (Array.isArray(raw.missingKinds) ? raw.missingKinds : []).filter((/** @type {unknown} */ k) => CARE_KINDS.includes(/** @type {string} */ (k)));
  return { ok: true, problems, injectionFlags, facts: { v: 1, fetchedAt: toIso(raw.fetchedAt), coverage: cov, matches, missingKinds, attribution: osmAttribution(matches, raw.coverage) } };
}
