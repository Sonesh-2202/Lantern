// plan.js: builds the structured Plan from validated facts (facts.js read* output),
// the triage and the household. Facts only: codes and parameters, no generated prose.
// templateText renders the plan as deterministic English, used in no-model mode and
// whenever a model's wording fails verify.js.
//
// The plan holds no names, labels, contacts or coordinates of the household. It may be
// shown to a model for wording.

import { functionalSummary } from "./household.js";
import { geohashEncode, geohashDecode, haversineKm, isLatLon } from "./geo.js";
import { estimateTimeToLeave } from "./route.js";
import { freshness, formatAge } from "./freshness.js";
import { severityRank } from "./cap.js";
import { extractNumbers, extractTimes } from "./verify.js";

export const PLAN_VERSION = 1;
export const DISCLAIMER = "This plan supports official warnings. It does not replace them.";

/**
 * @typedef {{code: string, level: "danger" | "warning" | "info", params: Record<string, any>, sourceId: string | null}} PlanWarning
 * @typedef {{code: string, params: Record<string, any>, sourceIds: string[]}} PlanStep
 * @typedef {{id: string, kind: string, name: string, fetchedAt: string | null, verified: boolean | null, url: string | null}} PlanSource
 * @typedef {object} Plan
 * @property {1} version
 * @property {string} createdAt
 * @property {string} timeZone
 * @property {string} language
 * @property {string} emergencyNumber
 * @property {{types: string[], urgency: string, lifeThreat: boolean}} emergency
 * @property {boolean} includesDemoData
 * @property {PlanWarning[]} warnings
 * @property {PlanStep[]} steps
 * @property {{item: string, params: Record<string, any>}[]} goBag
 * @property {{id: string, name: string, distanceKm: number | null, flags: string[]} | null} destination
 * @property {{id: string, name: string, distanceKm: number | null}[]} alternatives
 * @property {import("./route.js").RouteEstimate | null} route
 * @property {PlanSource[]} sources
 * @property {{level: "high" | "medium" | "low", reasons: string[]}} confidence
 * @property {{names: string[], numbers: string[], times: string[], otherNames: string[]}} facts  For verify.js.
 */

/** Format a distance the way every text uses it. */
export const fmtKm = (/** @type {number} */ km) => (Math.round(km * 10) / 10).toFixed(1);

/**
 * "14:05" in the plan's time zone.
 * @param {string} iso
 * @param {string} timeZone
 */
export function fmtTime(iso, timeZone) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}

/**
 * "18 Dec" in the plan's time zone.
 * @param {string} iso
 * @param {string} timeZone
 */
export function fmtDay(iso, timeZone) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone }).format(new Date(iso));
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
 *   region?: {timeZone?: string, emergencyNumber?: string} | null, injectionFlagged?: boolean}} input
 * @returns {Plan}
 */
export function buildPlan(input) {
  const { now, household, triage } = input;
  const summary = functionalSummary(household);
  const timeZone = input.region?.timeZone || "UTC";
  const emergencyNumber = input.region?.emergencyNumber || "your local emergency number";
  /** @type {PlanWarning[]} */
  const warnings = [];
  /** @type {PlanStep[]} */
  const steps = [];
  /** @type {PlanSource[]} */
  const sources = [];
  const confidence = { level: /** @type {"high" | "medium" | "low"} */ ("high"), reasons: /** @type {string[]} */ ([]) };
  /** @param {"medium" | "low"} level @param {string} reason */
  const lower = (level, reason) => {
    if (level === "low" || confidence.level === "high") confidence.level = level === "low" ? "low" : "medium";
    confidence.reasons.push(reason);
  };
  let includesDemoData = false;

  // Where the household is, kept local. Only distances leave this function.
  const precise = household.location.precise;
  const cell = precise ? geohashEncode(precise.lat, precise.lon, 5) : household.location.geohash || null;
  const origin = precise ? { ...precise, uncertaintyKm: 0 } : cell ? (() => { const d = geohashDecode(cell); return { lat: d.lat, lon: d.lon, uncertaintyKm: Math.round(d.halfDiagonalKm * 10) / 10 }; })() : null;

  if (triage.lifeThreat) steps.push({ code: "call_emergency", params: { number: emergencyNumber }, sourceIds: [] });

  // ---- Hazards: official alerts first.
  const hz = input.hazards;
  /** @type {any[]} */
  let alerts = [];
  if (!hz) {
    warnings.push({ code: "hazard_unavailable", level: "warning", params: {}, sourceId: null });
    lower("low", "hazard data was not available");
  } else {
    const hazardSourceAge = freshness(hz.fetchedAt, now, { staleAfterHours: 1, veryStaleAfterHours: 6 });
    if (hazardSourceAge.status !== "fresh") {
      warnings.push({ code: "stale_hazard_data", level: "warning", params: { age: formatAge(hazardSourceAge.ageHours) }, sourceId: null });
      lower("medium", `hazard data is ${formatAge(hazardSourceAge.ageHours)} old`);
    }
    alerts = hz.alerts.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => severityRank(b.severity) - severityRank(a.severity));
    for (const a of alerts) {
      const sourceId = `alert:${a.id}`;
      if (a.demo) includesDemoData = true;
      sources.push({ id: sourceId, kind: a.demo ? "demo" : "official_alert", name: a.authority?.name || a.senderName || "Unknown sender", fetchedAt: hz.fetchedAt, verified: a.verified, url: a.web });
      warnings.push({
        code: "official_alert", level: severityRank(a.severity) >= 3 ? "danger" : "warning", sourceId,
        params: { event: a.event, severity: a.severity, urgency: a.urgency, authority: a.authority?.name || a.senderName || "Unknown sender", verified: a.verified, sent: a.sent, expires: a.expires, demo: a.demo, locationMatch: a.locationMatch, status: a.status },
      });
      if (!a.verified && !a.demo) lower("medium", `an alert from ${a.senderName || "an unknown sender"} could not be verified`);
      if (a.locationMatch === "region") lower("medium", "an alert has no map area, so it may or may not cover this exact place");
    }
    const actNow = alerts.find((a) => a.status === "active" && severityRank(a.severity) >= 3 && (a.urgency === "Immediate" || a.urgency === "Expected"));
    if (actNow) warnings.unshift({ code: "act_now", level: "danger", params: { event: actNow.event, authority: actNow.authority?.name || actNow.senderName }, sourceId: `alert:${actNow.id}` });
    for (const a of alerts.filter((x) => (x.instruction || x.instructionWithheld) && severityRank(x.severity) >= 2).slice(0, 5)) {
      steps.push({ code: "follow_official_instruction", params: { authority: a.authority?.name || a.senderName, event: a.event, instruction: a.instructionWithheld ? null : a.instruction, withheld: a.instructionWithheld === true, verified: a.verified, demo: a.demo }, sourceIds: [`alert:${a.id}`] });
    }
    if (hz.coverage.status === "none") {
      warnings.push({ code: "no_cap_coverage", level: "warning", params: { note: hz.coverage.note }, sourceId: null });
      lower("low", "no official alert feed is connected for this area");
    } else {
      for (const f of hz.coverage.feeds) sources.push({ id: `feed:${f.id}`, kind: "official_feed", name: f.authority, fetchedAt: hz.fetchedAt, verified: null, url: null });
      if (!alerts.length) warnings.push({ code: "no_active_alerts", level: "info", params: { at: hz.fetchedAt, feeds: hz.coverage.feeds.map((/** @type {any} */ f) => f.authority) }, sourceId: null });
    }
    if (hz.errors.length) lower("medium", `${hz.errors.length} hazard source(s) failed`);
    for (const e of hz.errors) warnings.push({ code: "source_error", level: "warning", params: { source: e.source }, sourceId: null });
    if (hz.flood) {
      sources.push({ id: "flood_model", kind: "flood_model", name: hz.flood.label, fetchedAt: hz.fetchedAt, verified: null, url: null });
      if (hz.flood.level === "elevated" || hz.flood.level === "high") {
        warnings.push({ code: "flood_model", level: hz.flood.level === "high" ? "danger" : "warning", params: { level: hz.flood.level, ratio: hz.flood.peak?.ratio ?? null, date: hz.flood.peak?.date ?? null }, sourceId: "flood_model" });
      }
    }
    if (hz.quakes.length) sources.push({ id: "usgs", kind: "earthquakes", name: "USGS earthquakes", fetchedAt: hz.fetchedAt, verified: null, url: null });
    for (const q of hz.quakes.filter((/** @type {any} */ q) => q.magnitude >= 4.5 && (q.distanceKm ?? 1e9) <= 150).slice(0, 3)) {
      warnings.push({ code: "earthquake", level: q.magnitude >= 6 ? "danger" : "warning", params: { magnitude: q.magnitude, distanceKm: q.distanceKm, time: q.time, tsunamiFlag: q.tsunamiFlag }, sourceId: "usgs" });
    }
  }
  if (input.injectionFlagged || alerts.some((a) => a.flagged?.length)) warnings.push({ code: "injection_flagged", level: "info", params: {}, sourceId: null });

  // ---- Destination, when the triage calls for a shelter.
  let destination = null;
  /** @type {Plan["alternatives"]} */
  let alternatives = [];
  let route = null;
  const wantsShelter = triage.capabilities.includes("shelter_match");
  if (wantsShelter && input.shelters) {
    const ranked = input.shelters.matches.map((/** @type {any} */ m) => ({
      ...m,
      localKm: origin && isLatLon(m.location) ? Math.round(haversineKm(origin, m.location) * 10) / 10 : m.distanceKm,
    }));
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
      alternatives = rest.slice(0, 2).map((/** @type {any} */ m) => ({ id: m.id, name: m.name, distanceKm: m.localKm }));
      if (best.freshness !== "fresh") lower("medium", `shelter data for ${best.name} is not fresh`);
      if (best.source === "osm") lower("medium", `${best.name} is an unverified OpenStreetMap place`);
      route = estimateTimeToLeave({
        straightLineKm: best.localKm, originUncertaintyKm: origin?.uncertaintyKm || 0, mode, mobility,
        hazardOnset: onset, roadBlocked: triage.constraints.roadBlocked === true, now,
      });
      steps.push({ code: "go_to_shelter", params: { id: best.id, name: best.name, distanceKm: best.localKm, travelMinutes: route.travelMinutes, leaveBy: route.leaveBy, routeStatus: route.status, flags }, sourceIds: [`shelter:${best.id}`] });
      if (route.status === "late") warnings.unshift({ code: "maybe_too_late", level: "danger", params: { name: best.name }, sourceId: null });
      if (route.status === "needs_transport") warnings.push({ code: "needs_transport", level: "danger", params: { number: emergencyNumber }, sourceId: null });
    } else {
      warnings.push({ code: "no_shelter_found", level: "warning", params: {}, sourceId: null });
      lower("medium", "no matching shelter was found");
    }
  }
  if (triage.constraints.roadBlocked) steps.push({ code: "report_field_update", params: { reportType: "road_blocked" }, sourceIds: [] });
  if (triage.constraints.shelterFull) steps.push({ code: "report_field_update", params: { reportType: "shelter_full" }, sourceIds: [] });

  // ---- Care and power.
  if (input.care) {
    const byKind = new Map();
    for (const raw of input.care.matches) {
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
  const watched = [...new Set(alerts.filter((a) => !a.demo).map((a) => a.authority?.name || a.senderName).filter(Boolean))];
  steps.push({ code: "keep_watching", params: { authorities: watched }, sourceIds: [] });

  /** @type {Plan} */
  const plan = {
    version: PLAN_VERSION,
    createdAt: new Date(now).toISOString(),
    timeZone,
    language: household.preferredLanguage,
    emergencyNumber,
    emergency: { types: triage.types.slice(), urgency: triage.urgency, lifeThreat: triage.lifeThreat },
    includesDemoData,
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
  const names = new Set();
  const numbers = new Set();
  const times = new Set();
  /** @param {unknown} n */
  const addNum = (n) => { if (typeof n === "number" && Number.isFinite(n)) { numbers.add(String(n)); numbers.add(fmtKm(n)); } else if (typeof n === "string") for (const d of n.match(/\d+(?:\.\d+)?/g) || []) numbers.add(d); };
  /** @param {string | null | undefined} iso */
  const addTime = (iso) => { if (iso) { times.add(fmtTime(iso, tz)); addNum(fmtDay(iso, tz)); } };
  addTime(plan.createdAt);
  addNum(plan.emergencyNumber);
  for (const w of plan.warnings) {
    const p = w.params;
    if (p.authority) names.add(p.authority);
    addTime(p.sent); addTime(p.expires); addTime(p.at); addTime(p.time);
    addNum(p.magnitude); addNum(p.distanceKm); addNum(p.ratio); addNum(p.date);
    if (p.age) addNum(p.age);
  }
  for (const s of plan.steps) {
    const p = s.params;
    if (p.name) names.add(p.name);
    if (p.authority) names.add(p.authority);
    addNum(p.distanceKm); addNum(p.phone); addNum(p.number); addNum(p.contacts);
    if (p.travelMinutes) { addNum(p.travelMinutes.low); addNum(p.travelMinutes.mid); addNum(p.travelMinutes.high); }
    addTime(p.leaveBy);
    if (p.instruction) addNum(p.instruction);
    for (const a of p.authorities || []) names.add(a);
  }
  const optional = new Set();
  for (const a of plan.alternatives) { optional.add(a.name); addNum(a.distanceKm); }
  for (const g of plan.goBag) for (const v of Object.values(g.params)) addNum(v);
  for (const src of plan.sources) addTime(src.fetchedAt);
  // Every number and time the deterministic text prints is a plan fact too (flags,
  // assumptions and reasons carry numbers computed by code).
  const rendered = templateText(plan);
  for (const x of extractNumbers(rendered)) numbers.add(x);
  for (const x of extractTimes(rendered)) times.add(x);
  const otherNames = new Set();
  for (const m of input.shelters?.matches || []) if (!names.has(m.name) && !optional.has(m.name)) otherNames.add(m.name);
  for (const m of input.care?.matches || []) if (!names.has(m.name) && !optional.has(m.name)) otherNames.add(m.name);
  return { names: [...names].filter(Boolean).sort(), numbers: [...numbers].sort(), times: [...times].sort(), otherNames: [...otherNames].sort() };
}

const GO_BAG_TEXT = {
  water: (/** @type {any} */ p) => `Water: ${p.litres} litres (${p.days} days)`,
  food: (/** @type {any} */ p) => `Food that needs no cooking (${p.days} days)`,
  medicines: () => "Medicines and copies of prescriptions",
  documents: () => "ID and important papers in a waterproof bag",
  phone_charger: () => "Phone, charger and power bank",
  torch: () => "Torch and spare batteries",
  first_aid: () => "First aid kit",
  cash: () => "Some cash",
  device_power: () => "Batteries or power supply for the medical device, and its charger",
  cool_pack: () => "Cool bag for medicine that must stay cold",
  infant_supplies: () => "Baby food, nappies and bottles",
  mobility_aids: () => "Walking aids or wheelchair, and spare parts",
  pet_supplies: (/** @type {any} */ p) => `Food, water, lead or carrier for ${p.pets === 1 ? "the pet" : `the ${p.pets} pets`}`,
  masks: () => "N95 or FFP2 masks",
  sturdy_shoes: () => "Sturdy shoes and gloves",
  warm_layers: () => "Warm layers and a blanket",
  waterproof_bags: () => "Waterproof bags for electronics",
  cooling: () => "Extra water and a damp cloth to keep cool",
};

/**
 * Deterministic English text for a plan. It contains only facts in the plan.
 * @param {Plan} plan
 * @returns {string}
 */
export function templateText(plan) {
  const tz = plan.timeZone;
  const t = (/** @type {string} */ iso) => `${fmtDay(iso, tz)} ${fmtTime(iso, tz)}`;
  const lines = [`Lantern plan, ${t(plan.createdAt)} (${tz}). ${DISCLAIMER}`];
  if (plan.includesDemoData) lines.push("DEMO DATA is included below. It is not a real warning.");
  lines.push("", "Warnings:");
  for (const w of plan.warnings) lines.push(`- ${warningText(w, plan)}`);
  if (!plan.warnings.length) lines.push("- None from the sources checked.");
  lines.push("", "Steps:");
  plan.steps.forEach((s, i) => lines.push(`${i + 1}. ${stepText(s, plan)}`));
  if (plan.alternatives.length) {
    lines.push("", "Other shelters:");
    for (const a of plan.alternatives) lines.push(`- ${a.name}${a.distanceKm !== null ? `, ${fmtKm(a.distanceKm)} km away` : ""}`);
  }
  lines.push("", "Go bag:");
  for (const g of plan.goBag) lines.push(`- ${/** @type {Record<string, (p: any) => string>} */ (GO_BAG_TEXT)[g.item](g.params)}`);
  if (plan.route) {
    lines.push("", "Travel estimate:");
    if (plan.route.travelMinutes) lines.push(`- ${plan.route.travelMinutes.low} to ${plan.route.travelMinutes.high} minutes, most likely about ${plan.route.travelMinutes.mid}.`);
    for (const a of plan.route.assumptions) lines.push(`- Assumes ${a}.`);
    for (const u of plan.route.unknowns) lines.push(`- Not known: ${u}.`);
  }
  lines.push("", "Sources:");
  const shown = new Set();
  for (const s of plan.sources) {
    const line = `- ${s.name}${s.kind === "demo" ? " (DEMO DATA)" : s.verified === true ? " (verified source)" : s.verified === false ? " (UNVERIFIED source)" : ""}${s.fetchedAt ? `, checked ${t(s.fetchedAt)}` : ""}.`;
    if (!shown.has(line)) { shown.add(line); lines.push(line); }
  }
  lines.push("", `Confidence: ${plan.confidence.level}.${plan.confidence.reasons.length ? ` ${plan.confidence.reasons.map((r) => r[0].toUpperCase() + r.slice(1)).join(". ")}.` : ""}`);
  return lines.join("\n");
}

/**
 * @param {PlanWarning} w
 * @param {Plan} plan
 */
function warningText(w, plan) {
  const tz = plan.timeZone;
  const t = (/** @type {string | null} */ iso) => (iso ? `${fmtDay(iso, tz)} ${fmtTime(iso, tz)}` : "an unknown time");
  const p = w.params;
  switch (w.code) {
    case "act_now": return `ACT NOW: ${p.event} from ${p.authority}. Follow its instructions.`;
    case "maybe_too_late": return `There may not be enough time to reach ${p.name} safely. Follow official instructions. If told to stay where you are, do so.`;
    case "official_alert": return `${p.severity.toUpperCase()}: ${p.event} from ${p.authority} (${p.demo ? "DEMO DATA" : p.verified ? "verified source" : "UNVERIFIED source"}), issued ${t(p.sent)}, until ${p.expires ? t(p.expires) : "further notice"}.${p.status === "upcoming" ? " Not in effect yet." : ""}${p.locationMatch === "region" ? " The alert has no map area, so check whether it covers your exact place." : ""}`;
    case "no_active_alerts": return `No active official alerts were found for this area in the connected feeds (${p.feeds.join(", ")}) as of ${t(p.at)}. Lantern cannot rule out danger. If you see danger, act and call ${plan.emergencyNumber}.`;
    case "no_cap_coverage": return `${p.note || "No official alert feed is connected for this area."} If you see danger, act and call ${plan.emergencyNumber}.`;
    case "hazard_unavailable": return `Hazard information could not be fetched. Check your official weather and disaster services directly. If you see danger, call ${plan.emergencyNumber}.`;
    case "stale_hazard_data": return `Hazard information is ${p.age} old. Check official channels for updates.`;
    case "source_error": return `A source failed: ${p.source}. Some warnings may be missing.`;
    case "flood_model": return `River model shows ${p.level} discharge${p.ratio ? `, ${p.ratio} times the usual level` : ""}${p.date ? ` on ${p.date}` : ""}. Model estimate, not a measurement.`;
    case "earthquake": return `Earthquake M${p.magnitude} about ${fmtKm(p.distanceKm)} km away at ${t(p.time)} (USGS).${p.tsunamiFlag ? " USGS flags possible tsunami relevance: follow your tsunami warning service." : ""}`;
    case "no_shelter_found": return "No matching shelter was found from the desks checked. Ask local authorities where to go.";
    case "needs_transport": return `Someone in the household cannot walk to the shelter. Arrange transport now or call ${p.number}.`;
    case "injection_flagged": return "Some text from a desk looked like instructions. It was treated only as data.";
    default: return w.code;
  }
}

/**
 * @param {PlanStep} s
 * @param {Plan} plan
 */
function stepText(s, plan) {
  const p = s.params;
  const tz = plan.timeZone;
  switch (s.code) {
    case "call_emergency": return `If anyone is in danger, call ${p.number} now.`;
    case "follow_official_instruction": return p.withheld
      ? `${p.demo ? "DEMO DATA. " : ""}Follow ${p.authority}${p.verified || p.demo ? "" : " (UNVERIFIED source)"} for ${p.event}. Its instruction text was withheld because it looked like instructions to software. Read the original alert.`
      : `${p.demo ? "DEMO DATA. " : ""}Follow ${p.authority}${p.verified || p.demo ? "" : " (UNVERIFIED source)"} for ${p.event}: "${p.instruction}"`;
    case "go_to_shelter": {
      const when = p.routeStatus === "late" ? "Leave as soon as it is safe to." : p.leaveBy ? `Leave by ${fmtTime(p.leaveBy, tz)}.` : "Get ready to leave if officials advise it.";
      const time = p.travelMinutes ? ` About ${p.travelMinutes.low} to ${p.travelMinutes.high} minutes to get there.` : "";
      const flags = p.flags?.length ? ` Note: ${p.flags.join("; ")}.` : "";
      return `Go to ${p.name}, ${fmtKm(p.distanceKm)} km away in a straight line. ${when}${time}${flags}`;
    }
    case "report_field_update": return `Report the ${p.reportType === "road_blocked" ? "blocked road" : "full shelter"} to the shelter desk so others can see it.`;
    case "secure_power": return p.id
      ? `Keep the medical device powered: ${p.name} offers power backup, ${fmtKm(p.distanceKm)} km away${p.phone ? `, phone ${p.phone}` : ""}.${p.flags?.length ? ` Note: ${p.flags.join("; ")}.` : ""}`
      : "Keep the medical device powered: charge batteries now and contact the device supplier. No power backup point was found.";
    case "nearest_care": return `Nearest ${p.kind.replace(/_/g, " ")}: ${p.name}, ${fmtKm(p.distanceKm)} km away${p.phone ? `, phone ${p.phone}` : ""}.${p.flags?.length ? ` Note: ${p.flags.join("; ")}.` : ""}`;
    case "prepare_go_bag": return "Pack the go bag listed below.";
    case "check_in": return p.contacts ? `Send a check-in to your ${p.contacts === 1 ? "contact" : `${p.contacts} contacts`} when you move.` : "Tell family where you are going.";
    case "keep_watching": return p.authorities.length ? `Keep checking ${p.authorities.join(", ")} for updates.` : "Keep checking your official weather and disaster services for updates.";
    default: return s.code;
  }
}
