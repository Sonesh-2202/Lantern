// plan.js: builds the structured Plan from validated facts (facts.js read* output),
// the triage and the household. Facts only: codes and parameters, no generated prose.
// templateText renders the plan as deterministic text in one of the five plan languages
// (en, de, es, ta, hi). Its fixed wording comes from i18n.js; its facts come from the data.
// It is used in no-model mode and whenever a model's wording fails verify.js.
//
// The plan holds no names, labels, contacts or coordinates of the household. It may be
// shown to a model for wording.

import { functionalSummary } from "./household.js";
import { geohashEncode, geohashDecode, haversineKm, isLatLon } from "./geo.js";
import { estimateTimeToLeave } from "./route.js";
import { freshness } from "./freshness.js";
import { severityRank } from "./cap.js";
import { extractNumbers, extractTimes } from "./verify.js";
import { tr, expand, planLanguage, LOCALE } from "./i18n.js";
import { OSM_ATTRIBUTION } from "./osm.js";
import { textReviewFor } from "./strings/review.js";

export const PLAN_VERSION = 1;
export const DISCLAIMER = "This plan supports official warnings. It does not replace them.";
export const DRILL_MARKER = "DRILL";

/**
 * @typedef {{code: string, level: "danger" | "warning" | "info", params: Record<string, any>, sourceId: string | null}} PlanWarning
 * @typedef {{code: string, params: Record<string, any>, sourceIds: string[]}} PlanStep
 * @typedef {{id: string, kind: string, name: string, fetchedAt: string | null, verified: boolean | null, url: string | null}} PlanSource
 * @typedef {{key: string, params: Record<string, any>}} ReasonKey
 * @typedef {{alertId: string, event: string, authority: string, origin: "issuing_authority" | "demo_fixture" | "drill_fixture", language: string | null}} AlertTextTag
 * @typedef {object} Plan
 * @property {1} version
 * @property {string} createdAt
 * @property {string} timeZone
 * @property {string} language  The household's language tag, as given.
 * @property {string} textLanguage  The plan language the deterministic text uses (en, de, es, ta or hi).
 * @property {string} emergencyNumber
 * @property {{types: string[], urgency: string, lifeThreat: boolean}} emergency
 * @property {boolean} includesDemoData
 * @property {boolean} includesDrillData
 * @property {{label: "DRILL", scenario: string} | null} drill  Set on every drill plan.
 * @property {string[]} attribution  Data-source credits that must be shown with the plan, such as OpenStreetMap.
 * @property {{language: string, status: "unreviewed" | "reviewed" | null}} textReview  The review state of the plan text's language.
 * @property {AlertTextTag[]} alertText  Authority-written alert text, tagged with its origin and language code.
 * @property {PlanWarning[]} warnings
 * @property {PlanStep[]} steps
 * @property {{item: string, params: Record<string, any>}[]} goBag
 * @property {{id: string, name: string, distanceKm: number | null, flags: string[]} | null} destination
 * @property {{id: string, name: string, distanceKm: number | null, source: string}[]} alternatives
 * @property {import("./route.js").RouteEstimate | null} route
 * @property {PlanSource[]} sources
 * @property {{level: "high" | "medium" | "low", reasons: string[], reasonKeys: ReasonKey[]}} confidence
 * @property {{names: string[], numbers: string[], times: string[], otherNames: string[]}} facts  For verify.js.
 */

/** Format a distance the way every text uses it. Returns "?" when unknown. */
export const fmtKm = (/** @type {number | null | undefined} */ km) =>
  typeof km === "number" && Number.isFinite(km) ? (Math.round(km * 10) / 10).toFixed(1) : "?";

/**
 * "14:05" in the plan's time zone. Always 24-hour digits.
 * @param {string} iso
 * @param {string} timeZone
 */
export function fmtTime(iso, timeZone) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}

/**
 * "18 Dec" in the plan's time zone, with month names in the plan language.
 * @param {string} iso
 * @param {string} timeZone
 * @param {string} [lang]
 */
export function fmtDay(iso, timeZone, lang = "en") {
  return new Intl.DateTimeFormat(LOCALE[/** @type {keyof typeof LOCALE} */ (planLanguage(lang))] || "en-GB", { day: "numeric", month: "short", timeZone }).format(new Date(iso));
}

const HAZARD_GO_BAG = {
  masks: ["wildfire", "chemical", "air_quality"],
  sturdy_shoes: ["earthquake", "structural", "landslide"],
  warm_layers: ["cold", "storm"],
  waterproof_bags: ["flood", "storm", "tsunami"],
  cooling: ["heatwave"],
};

/**
 * Build the plan.
 * @param {{now: number, household: import("./household.js").Household, triage: import("./classify.js").Triage,
 *   hazards: any | null, shelters: any | null, care: any | null,
 *   region?: {timeZone?: string, emergencyNumber?: string} | null, injectionFlagged?: boolean,
 *   drillMode?: boolean}} input
 * @returns {Plan}
 */
export function buildPlan(input) {
  const { now, household, triage } = input;
  // Drill data is refused unless the caller has turned drill mode on. The hub checks this
  // too, by reading the facts with allowDrill; this check keeps the plan safe on its own.
  const hasDrillAlert = Array.isArray(input.hazards?.alerts) && input.hazards.alerts.some((/** @type {any} */ a) => a && a.drill === true);
  if (input.hazards && (input.hazards.drill || hasDrillAlert) && input.drillMode !== true) throw new Error("drill data refused: drill mode is off");
  const summary = functionalSummary(household);
  const timeZone = input.region?.timeZone || "UTC";
  const emergencyNumber = input.region?.emergencyNumber || "your local emergency number";
  /** @type {PlanWarning[]} */
  const warnings = [];
  /** @type {PlanStep[]} */
  const steps = [];
  /** @type {PlanSource[]} */
  const sources = [];
  const confidence = { level: /** @type {"high" | "medium" | "low"} */ ("high"), reasons: /** @type {string[]} */ ([]), reasonKeys: /** @type {ReasonKey[]} */ ([]) };
  /** @param {"medium" | "low"} level @param {string} key @param {Record<string, unknown>} [params] */
  const lower = (level, key, params = {}) => {
    if (level === "low" || confidence.level === "high") confidence.level = level === "low" ? "low" : "medium";
    confidence.reasons.push(expand("en", key, params));
    confidence.reasonKeys.push({ key, params });
  };
  let includesDemoData = false;
  let includesDrillData = false;
  /** @type {AlertTextTag[]} */
  const alertText = [];
  /** @type {{label: "DRILL", scenario: string} | null} */
  let drill = null;

  // Where the household is, kept local. Only distances leave this function.
  const precise = household.location.precise;
  const cell = precise ? geohashEncode(precise.lat, precise.lon, 5) : household.location.geohash || null;
  const origin = precise ? { ...precise, uncertaintyKm: 0 } : cell ? (() => { const d = geohashDecode(cell); return { lat: d.lat, lon: d.lon, uncertaintyKm: Math.round(d.halfDiagonalKm * 10) / 10 }; })() : null;

  if (triage.lifeThreat) steps.push({ code: "call_emergency", params: { number: emergencyNumber }, sourceIds: [] });

  // ---- Hazards: official alerts first.
  const hz = input.hazards;
  /** @type {any[]} */
  let alerts = [];
  if (hz && hz.drill) {
    drill = { label: DRILL_MARKER, scenario: String(hz.drill.scenario || "unknown") };
    includesDrillData = true;
  }
  if (!hz) {
    warnings.push({ code: "hazard_unavailable", level: "warning", params: {}, sourceId: null });
    lower("low", "reason.noHazard");
  } else {
    const hazardSourceAge = freshness(hz.fetchedAt, now, { staleAfterHours: 1, veryStaleAfterHours: 6 });
    if (hazardSourceAge.status !== "fresh") {
      warnings.push({ code: "stale_hazard_data", level: "warning", params: { ageHours: hazardSourceAge.ageHours }, sourceId: null });
      lower("medium", "reason.stale", { ageHours: hazardSourceAge.ageHours });
    }
    alerts = hz.alerts.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => severityRank(b.severity) - severityRank(a.severity));
    for (const a of alerts) {
      const sourceId = `alert:${a.id}`;
      if (a.demo) includesDemoData = true;
      if (a.drill) includesDrillData = true;
      const kind = a.drill ? "drill" : a.demo ? "demo" : "official_alert";
      // Authority-written text keeps its origin and, when known, its language code. Demo and
      // drill wording was written by Lantern, so it is tagged as such.
      alertText.push({
        alertId: a.id,
        event: a.event,
        authority: a.authority?.name || a.senderName || "Unknown sender",
        origin: a.drill ? "drill_fixture" : a.demo ? "demo_fixture" : "issuing_authority",
        language: !a.drill && !a.demo && a.language && a.language !== "und" ? String(a.language) : null,
      });
      sources.push({ id: sourceId, kind, name: a.authority?.name || a.senderName || "Unknown sender", fetchedAt: hz.fetchedAt, verified: a.verified, url: a.web });
      warnings.push({
        code: "official_alert", level: severityRank(a.severity) >= 3 ? "danger" : "warning", sourceId,
        params: { event: a.event, severity: a.severity, urgency: a.urgency, authority: a.authority?.name || a.senderName || "Unknown sender", verified: a.verified, sent: a.sent, expires: a.expires, demo: a.demo, drill: !!a.drill, locationMatch: a.locationMatch, status: a.status },
      });
      if (!a.verified && !a.demo && !a.drill) lower("medium", "reason.unverifiedAlert", { sender: a.senderName || null });
      if (a.locationMatch === "region") lower("medium", "reason.noMapArea");
    }
    const actNow = alerts.find((a) => a.status === "active" && severityRank(a.severity) >= 3 && (a.urgency === "Immediate" || a.urgency === "Expected"));
    if (actNow) warnings.unshift({ code: "act_now", level: "danger", params: { event: actNow.event, authority: actNow.authority?.name || actNow.senderName }, sourceId: `alert:${actNow.id}` });
    for (const a of alerts.filter((x) => (x.instruction || x.instructionWithheld) && severityRank(x.severity) >= 2).slice(0, 5)) {
      steps.push({ code: "follow_official_instruction", params: { authority: a.authority?.name || a.senderName, event: a.event, instruction: a.instructionWithheld ? null : a.instruction, withheld: a.instructionWithheld === true, verified: a.verified, demo: a.demo, drill: !!a.drill }, sourceIds: [`alert:${a.id}`] });
    }
    if (hz.coverage.status === "none" || !Array.isArray(hz.coverage.feeds) || hz.coverage.feeds.length === 0) {
      warnings.push({ code: "no_cap_coverage", level: "warning", params: { note: hz.coverage.note }, sourceId: null });
      lower("low", "reason.noFeed");
    } else {
      for (const f of hz.coverage.feeds) sources.push({ id: `feed:${f.id}`, kind: "official_feed", name: f.authority, fetchedAt: hz.fetchedAt, verified: null, url: null });
      if (!alerts.length) warnings.push({ code: "no_active_alerts", level: "info", params: { at: hz.fetchedAt, feeds: hz.coverage.feeds.map((/** @type {any} */ f) => f.authority) }, sourceId: null });
    }
    if (hz.errors.length) lower("medium", "reason.sourcesFailed", { count: hz.errors.length });
    for (const e of hz.errors) warnings.push({ code: "source_error", level: "warning", params: { source: e.source }, sourceId: null });
    if (hz.flood) {
      sources.push({ id: "flood_model", kind: "flood_model", name: hz.flood.label, fetchedAt: hz.fetchedAt, verified: null, url: null });
      if (hz.flood.level === "elevated" || hz.flood.level === "high") {
        warnings.push({ code: "flood_model", level: hz.flood.level === "high" ? "danger" : "warning", params: { level: hz.flood.level, ratio: hz.flood.peak?.ratio ?? null, date: hz.flood.peak?.date ?? null }, sourceId: "flood_model" });
      } else if (hz.flood.status === "unknown" || hz.flood.level === "unknown") {
        warnings.push({ code: "source_error", level: "warning", params: { source: hz.flood.label || "flood model" }, sourceId: "flood_model" });
      }
    }
    if (hz.quakes.length) sources.push({ id: "usgs", kind: "earthquakes", name: "USGS earthquakes", fetchedAt: hz.fetchedAt, verified: null, url: null });
    for (const q of hz.quakes.filter((/** @type {any} */ q) => q.tsunamiFlag === true || (q.magnitude >= 4.5 && (q.distanceKm ?? 1e9) <= 150)).slice(0, 3)) {
      warnings.push({ code: "earthquake", level: q.tsunamiFlag || q.magnitude >= 6 ? "danger" : "warning", params: { magnitude: q.magnitude, distanceKm: q.distanceKm, time: q.time, tsunamiFlag: q.tsunamiFlag }, sourceId: "usgs" });
    }
  }
  if (input.injectionFlagged || alerts.some((a) => a.flagged?.length)) warnings.push({ code: "injection_flagged", level: "info", params: {}, sourceId: null });

  // ---- Destination, when the triage calls for a shelter.
  let destination = null;
  /** @type {Plan["alternatives"]} */
  let alternatives = [];
  let route = null;
  const wantsShelter = triage.capabilities.includes("shelter_match");
  // A desk that was wanted and gave no usable answer is named, never left out of the plan silently.
  if (wantsShelter && !input.shelters) warnings.push({ code: "shelter_not_checked", level: "warning", params: { number: emergencyNumber }, sourceId: null });
  if (triage.capabilities.includes("care_find") && !input.care) warnings.push({ code: "care_not_checked", level: "warning", params: { number: emergencyNumber }, sourceId: null });
  if (wantsShelter && input.shelters) {
    if (input.shelters.coverage?.note && /could not|error|not shown|unavailable|memory-fallback/i.test(input.shelters.coverage.note)) {
      warnings.push({ code: "source_error", level: "warning", params: { source: input.shelters.coverage.note }, sourceId: null });
    }
    const allRanked = input.shelters.matches.map((/** @type {any} */ m) => ({
      ...m,
      localKm: origin && isLatLon(m.location) ? Math.round(haversineKm(origin, m.location) * 10) / 10 : m.distanceKm,
    }));
    const ranked = allRanked.filter((/** @type {any} */ m) => m.status !== "closed" && m.status !== "full");
    const [best, ...rest] = ranked;
    if (best) {
      sources.push({ id: `shelter:${best.id}`, kind: best.source === "osm" ? "osm" : best.source === "demo" ? "demo" : "shelter_desk", name: best.publisher, fetchedAt: input.shelters.fetchedAt, verified: null, url: null });
      if (best.source === "demo") includesDemoData = true;
      const onset = alerts.filter((a) => a.status === "upcoming").map((a) => a.onset || a.effective).filter(Boolean).sort()[0] || null;
      const mode = triage.constraints.noVehicle || summary.vehicle === false ? "walk" : summary.vehicle === true ? "drive" : "unknown";
      const mobility = triage.constraints.limitedMobility && summary.worstMobility === "full" ? "limited" : summary.worstMobility;
      // The desk measured from the area cell; the hub knows the real start point, so
      // distance-based flags are redone here.
      const flags = best.flags.filter((/** @type {string} */ f) => !/far on foot/.test(f));
      const walkingRangeKm = mobility === "full" ? 3 : mobility === "limited" ? 1 : 0.5;
      if (mode === "walk" && best.localKm !== null && best.localKm > walkingRangeKm) flags.push(`about ${fmtKm(best.localKm)} km, which is far on foot for this household`);
      destination = { id: best.id, name: best.name, distanceKm: best.localKm, flags };
      alternatives = rest.slice(0, 2).map((/** @type {any} */ m) => ({ id: m.id, name: m.name, distanceKm: m.localKm, source: m.source }));
      if (alternatives.some((a) => a.source === "demo")) includesDemoData = true;
      if (best.freshness !== "fresh") lower("medium", "reason.shelterStale", { name: best.name });
      if (best.source === "osm") lower("medium", "reason.osmPlace", { name: best.name });
      route = estimateTimeToLeave({
        straightLineKm: best.localKm, originUncertaintyKm: origin?.uncertaintyKm || 0, mode, mobility,
        hazardOnset: onset, roadBlocked: triage.constraints.roadBlocked === true, now,
      });
      steps.push({ code: "go_to_shelter", params: { id: best.id, name: best.name, distanceKm: best.localKm, travelMinutes: route.travelMinutes, leaveBy: route.leaveBy, routeStatus: route.status, flags }, sourceIds: [`shelter:${best.id}`] });
      if (route.status === "late") warnings.unshift({ code: "maybe_too_late", level: "danger", params: { name: best.name }, sourceId: null });
      if (route.status === "needs_transport") warnings.push({ code: "needs_transport", level: "danger", params: { number: emergencyNumber }, sourceId: null });
    } else {
      warnings.push({ code: "no_shelter_found", level: "warning", params: {}, sourceId: null });
      lower("medium", "reason.noShelter");
    }
  }
  if (triage.constraints.roadBlocked) steps.push({ code: "report_field_update", params: { reportType: "road_blocked" }, sourceIds: [] });
  if (triage.constraints.shelterFull) steps.push({ code: "report_field_update", params: { reportType: "shelter_full" }, sourceIds: [] });

  // ---- Care and power.
  if (input.care) {
    if (input.care.coverage?.note && /could not|error|unavailable/i.test(input.care.coverage.note)) {
      warnings.push({ code: "source_error", level: "warning", params: { source: input.care.coverage.note }, sourceId: null });
    }
    if (Array.isArray(input.care.missingKinds) && input.care.missingKinds.length > 0) {
      warnings.push({ code: "missing_care", level: "warning", params: { kinds: input.care.missingKinds }, sourceId: null });
    }
    const byKind = new Map();
    for (const raw of input.care.matches) {
      if (raw.status === "closed") continue;
      const m = { ...raw, distanceKm: origin && isLatLon(raw.location) ? Math.round(haversineKm(origin, raw.location) * 10) / 10 : raw.distanceKm };
      if (!byKind.has(m.kind)) byKind.set(m.kind, m);
    }
    if (summary.powerDependent && (triage.types.includes("power_outage") || byKind.has("power_backup"))) {
      const p = byKind.get("power_backup");
      steps.push({ code: "secure_power", params: p ? { id: p.id, name: p.name, distanceKm: p.distanceKm, phone: p.phone, flags: p.flags } : { id: null }, sourceIds: p ? [`care:${p.id}`] : [] });
    }
    for (const [kind, m] of byKind) {
      sources.push({ id: `care:${m.id}`, kind: m.source === "osm" ? "osm" : m.source === "demo" ? "demo" : "care_desk", name: m.publisher, fetchedAt: input.care.fetchedAt, verified: null, url: null });
      if (m.source === "demo") includesDemoData = true;
      if (kind !== "power_backup") steps.push({ code: "nearest_care", params: { kind, id: m.id, name: m.name, distanceKm: m.distanceKm, phone: m.phone, flags: m.flags }, sourceIds: [`care:${m.id}`] });
    }
  } else if (summary.powerDependent && triage.types.includes("power_outage")) {
    steps.push({ code: "secure_power", params: { id: null }, sourceIds: [] });
  }

  // ---- Go bag, check-in, keep watching.
  const goBag = goBagFor(summary, triage.types);
  steps.push({ code: "prepare_go_bag", params: { items: goBag.length }, sourceIds: [] });
  if (household.checkin.contactIds.length || triage.capabilities.includes("family_checkin")) {
    steps.push({ code: "check_in", params: { contacts: household.checkin.contactIds.length }, sourceIds: [] });
  }
  const watched = [...new Set(alerts.filter((a) => !a.demo && !a.drill).map((a) => a.authority?.name || a.senderName).filter(Boolean))];
  steps.push({ code: "keep_watching", params: { authorities: watched }, sourceIds: [] });

  // Credit for the data sources the plan shows. OpenStreetMap places need the ODbL notice.
  const osmUsed = sources.some((s) => s.kind === "osm") || alternatives.some((a) => a.source === "osm");

  /** @type {Plan} */
  const plan = {
    version: PLAN_VERSION,
    createdAt: new Date(now).toISOString(),
    timeZone,
    language: household.preferredLanguage,
    textLanguage: planLanguage(household.preferredLanguage),
    emergencyNumber,
    emergency: { types: triage.types.slice(), urgency: triage.urgency, lifeThreat: triage.lifeThreat },
    includesDemoData,
    includesDrillData,
    drill,
    textReview: textReviewFor(planLanguage(household.preferredLanguage)),
    alertText,
    attribution: osmUsed ? [OSM_ATTRIBUTION] : [],
    warnings, steps, goBag, destination, alternatives, route, sources,
    confidence,
    facts: { names: [], numbers: [], times: [], otherNames: [] },
  };
  plan.facts = planFacts(plan, input);
  return plan;
}

/**
 * @param {import("./household.js").FunctionalSummary} s
 * @param {string[]} types
 */
function goBagFor(s, types) {
  /** @type {{item: string, params: Record<string, any>}[]} */
  const items = [
    { item: "water", params: { litres: s.people * 9, days: 3 } },
    { item: "food", params: { days: 3 } },
    { item: "medicines", params: {} },
    { item: "documents", params: {} },
    { item: "phone_charger", params: {} },
    { item: "torch", params: {} },
    { item: "first_aid", params: {} },
    { item: "cash", params: {} },
  ];
  if (s.powerDependent) items.push({ item: "device_power", params: {} });
  if (s.refrigeratedMedication) items.push({ item: "cool_pack", params: {} });
  if (s.ageBands.infant) items.push({ item: "infant_supplies", params: {} });
  if (s.worstMobility !== "full") items.push({ item: "mobility_aids", params: {} });
  if (s.petCount) items.push({ item: "pet_supplies", params: { pets: s.petCount } });
  for (const [item, hazards] of Object.entries(HAZARD_GO_BAG)) if (types.some((t) => hazards.includes(t))) items.push({ item, params: {} });
  return items;
}

/**
 * The names, numbers and times the plan's text may contain, for verify.js.
 * @param {Plan} plan
 * @param {{hazards: any, shelters: any, care: any}} input
 */
function planFacts(plan, input) {
  const tz = plan.timeZone;
  const lang = plan.textLanguage;
  const names = new Set();
  const numbers = new Set();
  const times = new Set();
  /** @param {unknown} n */
  const addNum = (n) => { if (typeof n === "number" && Number.isFinite(n)) { numbers.add(String(n)); numbers.add(fmtKm(n)); } else if (typeof n === "string") for (const d of n.match(/\d+(?:\.\d+)?/g) || []) numbers.add(d); };
  /** @param {string | null | undefined} iso */
  const addTime = (iso) => { if (iso) { times.add(fmtTime(iso, tz)); addNum(fmtDay(iso, tz, lang)); } };
  addTime(plan.createdAt);
  addNum(plan.emergencyNumber);
  for (const w of plan.warnings) {
    const p = w.params;
    if (p.authority) names.add(p.authority);
    addTime(p.sent); addTime(p.expires); addTime(p.at); addTime(p.time);
    addNum(p.magnitude); addNum(p.distanceKm); addNum(p.ratio); addNum(p.date);
  }
  for (const s of plan.steps) {
    const p = s.params;
    if (p.name) names.add(p.name);
    if (p.authority) names.add(p.authority);
    addNum(p.distanceKm); addNum(p.phone); addNum(p.number); addNum(p.contacts);
    if (p.travelMinutes) { addNum(p.travelMinutes.low); addNum(p.travelMinutes.mid); addNum(p.travelMinutes.high); }
    addTime(p.leaveBy);
    for (const a of p.authorities || []) names.add(a);
  }
  const optional = new Set();
  for (const a of plan.alternatives) { optional.add(a.name); addNum(a.distanceKm); }
  for (const g of plan.goBag) for (const v of Object.values(g.params)) addNum(v);
  for (const src of plan.sources) addTime(src.fetchedAt);
  // Every number and time the deterministic text prints is a plan fact too (flags,
  // assumptions and reasons carry numbers computed by code).
  const rendered = templateText(plan, lang);
  for (const x of extractNumbers(rendered)) numbers.add(x);
  for (const x of extractTimes(rendered)) times.add(x);
  const otherNames = new Set();
  for (const m of input.shelters?.matches || []) if (!names.has(m.name) && !optional.has(m.name)) otherNames.add(m.name);
  for (const m of input.care?.matches || []) if (!names.has(m.name) && !optional.has(m.name)) otherNames.add(m.name);
  return { names: [...names].filter(Boolean).sort(), numbers: [...numbers].sort(), times: [...times].sort(), otherNames: [...otherNames].sort() };
}

const SEVERITY_KEYS = ["Extreme", "Severe", "Moderate", "Minor", "Unknown"];

/**
 * Deterministic text for a plan, in its language (en, de, es, ta or hi). It contains only
 * facts in the plan, and fixed wording from i18n.js.
 * @param {Plan} plan
 * @param {string} [lang]  Defaults to the plan's own text language.
 * @returns {string}
 */
export function templateText(plan, lang = plan.textLanguage || "en") {
  const L = planLanguage(lang);
  const T = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ params = {}) => expand(L, key, params);
  const tz = plan.timeZone;
  const t = (/** @type {string} */ iso) => `${fmtDay(iso, tz, L)} ${fmtTime(iso, tz)}`;
  const lines = [T("plan.title", { when: t(plan.createdAt), zone: tz, disclaimer: T("plan.disclaimer") })];
  if (plan.drill || plan.includesDrillData) {
    lines.push(T("drill.banner"));
    lines.push(T("plan.drillIncluded"));
  }
  if (plan.includesDemoData) lines.push(T("plan.demoIncluded"));
  if (plan.textReview && plan.textReview.status === "unreviewed") lines.push(T("review.unreviewed"));
  lines.push("", T("sec.warnings"));
  for (const w of plan.warnings) lines.push(`- ${warningText(w, plan, L)}`);
  if (!plan.warnings.length) lines.push(`- ${T("warn.none")}`);
  lines.push("", T("sec.steps"));
  plan.steps.forEach((s, i) => lines.push(`${i + 1}. ${stepText(s, plan, L)}`));
  if (plan.alternatives.length) {
    lines.push("", T("sec.alternatives"));
    for (const a of plan.alternatives) lines.push(`- ${a.distanceKm !== null ? T("alt.item", { name: a.name, km: fmtKm(a.distanceKm) }) : T("alt.itemNoKm", { name: a.name })}`);
  }
  lines.push("", T("sec.goBag"));
  for (const g of plan.goBag) lines.push(`- ${bagText(g, L)}`);
  if (plan.route) {
    lines.push("", T("sec.travel"));
    if (plan.route.travelMinutes) lines.push(`- ${T("travel.range", { low: plan.route.travelMinutes.low, high: plan.route.travelMinutes.high, mid: plan.route.travelMinutes.mid })}`);
    for (const a of plan.route.assumptionKeys) lines.push(`- ${T("travel.assumes", { text: expand(L, a.key, a.params) })}`);
    for (const u of plan.route.unknownKeys) lines.push(`- ${T("travel.notKnown", { text: expand(L, u.key, u.params) })}`);
  }
  lines.push("", T("sec.sources"));
  const shown = new Set();
  for (const s of plan.sources) {
    const badge = s.kind === "drill" ? T("src.badge.drill") : s.kind === "demo" ? T("src.badge.demo") : s.verified === true ? T("src.badge.verified") : s.verified === false ? T("src.badge.unverified") : "";
    const checked = s.fetchedAt ? T("src.checked", { when: t(s.fetchedAt) }) : "";
    const line = badge ? T("src.line.badged", { name: s.name, badge, checked }) : T("src.line.plain", { name: s.name, checked });
    if (!shown.has(line)) { shown.add(line); lines.push(`- ${line}`); }
  }
  if (plan.attribution && plan.attribution.length) lines.push(`- ${T("osm.line", { attribution: plan.attribution.join("; ") })}`);
  const reasons = plan.confidence.reasonKeys.map((r) => { const s = expand(L, r.key, r.params); return s[0].toUpperCase() + s.slice(1); });
  lines.push("", T("conf.line", { level: T(`conf.${plan.confidence.level}`), reasons: reasons.length ? ` ${reasons.join(". ")}.` : "" }));
  return lines.join("\n");
}

/**
 * @param {PlanWarning} w
 * @param {Plan} plan
 * @param {string} L
 */
function warningText(w, plan, L) {
  const T = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ params = {}) => expand(L, key, params);
  const tz = plan.timeZone;
  const t = (/** @type {string | null} */ iso) => (iso ? `${fmtDay(iso, tz, L)} ${fmtTime(iso, tz)}` : T("warn.unknownTime"));
  const p = w.params;
  switch (w.code) {
    case "act_now": return T("warn.actNow", { event: p.event, authority: p.authority });
    case "maybe_too_late": return T("warn.maybeTooLate", { name: p.name });
    case "official_alert": {
      const badge = p.drill ? T("src.badge.drill") : p.demo ? T("src.badge.demo") : p.verified ? T("src.badge.verified") : T("src.badge.unverified");
      const severity = SEVERITY_KEYS.includes(p.severity) ? p.severity : "Unknown";
      const upper = T(`sev.${severity}`).toLocaleUpperCase(LOCALE[/** @type {keyof typeof LOCALE} */ (L)] || "en-GB");
      return T("warn.official", {
        severity: upper, event: p.event, authority: p.authority, badge,
        sent: t(p.sent), until: p.expires ? t(p.expires) : T("warn.untilFurther"),
        upcoming: p.status === "upcoming" ? T("warn.upcoming") : "",
        region: p.locationMatch === "region" ? T("warn.noMapArea") : "",
      });
    }
    case "no_active_alerts": return T("warn.noActive", { feeds: p.feeds.join(", "), at: t(p.at), number: plan.emergencyNumber });
    case "no_cap_coverage": {
      // The note in config is English. Other languages use their own wording.
      const note = L === "en" && p.note ? p.note : T("warn.noCoverageDefault");
      return T("warn.noCoverage", { note, number: plan.emergencyNumber });
    }
    case "hazard_unavailable": return T("warn.hazardUnavailable", { number: plan.emergencyNumber });
    case "shelter_not_checked": return T("warn.shelterNotChecked", { number: plan.emergencyNumber });
    case "care_not_checked": return T("warn.careNotChecked", { number: plan.emergencyNumber });
    case "stale_hazard_data": return T("warn.stale", { ageHours: p.ageHours });
    case "source_error": return T("warn.sourceError", { source: p.source });
    case "flood_model": return T("warn.flood", {
      level: T(`river.${p.level}`),
      ratio: p.ratio ? T("warn.floodRatio", { ratio: p.ratio }) : "",
      date: p.date ? T("warn.floodDate", { date: p.date }) : "",
    });
    case "earthquake": return T("warn.quake", {
      magnitude: p.magnitude, km: fmtKm(p.distanceKm), time: t(p.time),
      tsunami: p.tsunamiFlag ? T("warn.quakeTsunami") : "",
    });
    case "missing_care": return `No nearby ${Array.isArray(p.kinds) ? p.kinds.map((/** @type {unknown} */ k) => String(k).replace(/_/g, " ")).join(", ") : "care resource"} found.`;
    case "no_shelter_found": return T("warn.noShelter");
    case "needs_transport": return T("warn.needsTransport", { number: p.number });
    case "injection_flagged": return T("warn.injection");
    default: return w.code;
  }
}

/**
 * @param {PlanStep} s
 * @param {Plan} plan
 * @param {string} L
 */
function stepText(s, plan, L) {
  const T = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ params = {}) => expand(L, key, params);
  const p = s.params;
  const tz = plan.timeZone;
  /** @param {string[]} flags */
  const flagText = (flags) => (flags && flags.length ? T("step.flags", { flags: flags.join("; ") }) : "");
  switch (s.code) {
    case "call_emergency": return T("step.callEmergency", { number: p.number });
    case "follow_official_instruction": {
      const prefix = p.drill ? T("step.prefix.drill") : p.demo ? T("step.prefix.demo") : "";
      const unverified = p.verified || p.demo || p.drill ? "" : T("step.unverified");
      return p.withheld
        ? T("step.followWithheld", { prefix, authority: p.authority, unverified, event: p.event })
        : T("step.follow", { prefix, authority: p.authority, unverified, event: p.event, instruction: p.instruction });
    }
    case "go_to_shelter": {
      const when = p.routeStatus === "late" ? T("step.leaveSoon") : p.leaveBy ? T("step.leaveBy", { time: fmtTime(p.leaveBy, tz) }) : T("step.leaveIfAdvised");
      const time = p.travelMinutes ? T("step.travelTime", { low: p.travelMinutes.low, high: p.travelMinutes.high }) : "";
      const rawLine = T("step.goShelter", { name: p.name, km: fmtKm(p.distanceKm), when, time, flags: flagText(p.flags) });
      return typeof p.distanceKm === "number" ? rawLine : rawLine.replace(/,\s*\?\s*km[^.,;]*/i, "");
    }
    case "report_field_update": return T("step.report", { what: T(p.reportType === "road_blocked" ? "report.road" : "report.full") });
    case "secure_power": return p.id
      ? (() => {
        const line = T("step.powerHere", { name: p.name, km: fmtKm(p.distanceKm), phone: p.phone ? T("step.phone", { phone: p.phone }) : "", flags: flagText(p.flags) });
        return typeof p.distanceKm === "number" ? line : line.replace(/,\s*\?\s*km/i, "");
      })()
      : T("step.powerNone");
    case "nearest_care": {
      const line = T("step.nearest", { kind: T(`kind.${p.kind}`), name: p.name, km: fmtKm(p.distanceKm), phone: p.phone ? T("step.phone", { phone: p.phone }) : "", flags: flagText(p.flags) });
      return typeof p.distanceKm === "number" ? line : line.replace(/,\s*\?\s*km/i, "");
    }
    case "prepare_go_bag": return T("step.packBag");
    case "check_in": return p.contacts
      ? (p.contacts === 1 ? T("step.checkinOne") : T("step.checkinMany", { count: p.contacts }))
      : T("step.checkinNone");
    case "keep_watching": return p.authorities.length ? T("step.watchList", { list: p.authorities.join(", ") }) : T("step.watchNone");
    default: return s.code;
  }
}

/**
 * @param {{item: string, params: Record<string, any>}} g
 * @param {string} L
 */
function bagText(g, L) {
  const key = g.item === "pet_supplies" ? (g.params.pets === 1 ? "bag.pet_one" : "bag.pet_many") : `bag.${g.item}`;
  return expand(L, key, g.params);
}

/**
 * The go bag as plain lines, in the plan's language.
 * @param {Plan} plan
 * @param {string} [lang]
 * @returns {string[]}
 */
export function goBagLines(plan, lang = plan.textLanguage || "en") {
  const L = planLanguage(lang);
  return plan.goBag.map((g) => bagText(g, L));
}
