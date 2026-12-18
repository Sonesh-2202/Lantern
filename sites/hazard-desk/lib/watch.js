// watch.js: proactive threshold watch. Compares refreshed hazard, sensor and shelter
// facts with the previous ones and decides whether to interrupt the visitor with an
// action prompt. Pure functions; the hub decides when to refresh.

import { severityRank } from "./cap.js";
import { toMs } from "./freshness.js";

const URGENCY_RANK = { Immediate: 4, Expected: 3, Future: 2, Past: 1, Unknown: 0 };
const FLOOD_RANK = { unknown: 0, normal: 1, elevated: 2, high: 3 };

/**
 * @typedef {{code: string, level: "notice" | "act_now", params: Record<string, any>}} Change
 */

/**
 * Differences between two readHazardFacts outputs. A missing previous state counts as
 * empty, so every alert is new.
 * @param {any | null} prev
 * @param {any} curr
 * @returns {Change[]}
 */
export function diffHazardFacts(prev, curr) {
  /** @type {Change[]} */
  const changes = [];
  const before = new Map((prev?.alerts || []).map((/** @type {any} */ a) => [a.id, a]));
  const now = new Set();
  for (const a of curr.alerts) {
    now.add(a.id);
    const old = before.get(a.id);
    const serious = severityRank(a.severity) >= 3 || a.urgency === "Immediate";
    if (!old) {
      changes.push({ code: "new_alert", level: serious ? "act_now" : "notice", params: { id: a.id, event: a.event, severity: a.severity, authority: a.authority?.name || a.senderName, demo: a.demo } });
    } else if (severityRank(a.severity) > severityRank(old.severity) || (URGENCY_RANK[/** @type {keyof URGENCY_RANK} */ (a.urgency)] ?? 0) > (URGENCY_RANK[/** @type {keyof URGENCY_RANK} */ (old.urgency)] ?? 0)) {
      changes.push({ code: "alert_escalated", level: serious ? "act_now" : "notice", params: { id: a.id, event: a.event, from: `${old.severity}/${old.urgency}`, to: `${a.severity}/${a.urgency}`, authority: a.authority?.name || a.senderName, demo: a.demo } });
    }
  }
  for (const [id, a] of before) if (!now.has(id)) changes.push({ code: "alert_ended", level: "notice", params: { id, event: a.event, authority: a.authority?.name || a.senderName } });
  const fb = FLOOD_RANK[/** @type {keyof FLOOD_RANK} */ (prev?.flood?.level || "unknown")] ?? 0;
  const fa = FLOOD_RANK[/** @type {keyof FLOOD_RANK} */ (curr.flood?.level || "unknown")] ?? 0;
  if (fa > fb && fa >= 2) changes.push({ code: "flood_rising", level: fa >= 3 ? "act_now" : "notice", params: { level: curr.flood.level } });
  const oldQuakes = new Set((prev?.quakes || []).map((/** @type {any} */ q) => q.id));
  for (const q of curr.quakes) {
    if (!oldQuakes.has(q.id) && q.magnitude >= 4.5 && (q.distanceKm ?? 1e9) <= 150) {
      changes.push({ code: "new_quake", level: q.magnitude >= 6 || q.tsunamiFlag ? "act_now" : "notice", params: { magnitude: q.magnitude, distanceKm: q.distanceKm, tsunamiFlag: q.tsunamiFlag } });
    }
  }
  if (prev && prev.coverage?.status === "cap" && curr.coverage.status !== "cap") changes.push({ code: "coverage_lost", level: "notice", params: {} });
  if (curr.errors.length > (prev?.errors?.length || 0)) changes.push({ code: "source_failed", level: "notice", params: { sources: curr.errors.map((/** @type {any} */ e) => e.source) } });
  return changes;
}

/**
 * Rate of rise from water-level readings, by least squares over a time window.
 * @param {{t: number | string, levelCm: number}[]} readings
 * @param {{now: number, windowMinutes?: number, staleMinutes?: number, minSamples?: number}} options
 * @returns {{status: "ok" | "insufficient" | "stale", cmPerHour: number | null, latestCm: number | null, latestAt: string | null, samples: number, ageMinutes: number | null}}
 */
export function rateOfRise(readings, options) {
  const windowMs = (options.windowMinutes ?? 60) * 60_000;
  const pts = [];
  for (const r of Array.isArray(readings) ? readings : []) {
    const t = typeof r?.t === "number" ? r.t : toMs(r?.t);
    if (t !== null && Number.isFinite(t) && typeof r.levelCm === "number" && Number.isFinite(r.levelCm) && t <= options.now + 60_000) pts.push({ t, y: r.levelCm });
  }
  pts.sort((a, b) => a.t - b.t);
  const latest = pts[pts.length - 1];
  const base = { cmPerHour: null, latestCm: latest ? latest.y : null, latestAt: latest ? new Date(latest.t).toISOString() : null, samples: 0, ageMinutes: latest ? Math.round((options.now - latest.t) / 60_000) : null };
  if (!latest) return { ...base, status: "insufficient" };
  if ((options.now - latest.t) / 60_000 > (options.staleMinutes ?? 30)) return { ...base, status: "stale" };
  const win = pts.filter((p) => p.t >= latest.t - windowMs);
  if (win.length < (options.minSamples ?? 3) || latest.t - win[0].t < 10 * 60_000) return { ...base, samples: win.length, status: "insufficient" };
  const mt = win.reduce((s, p) => s + p.t, 0) / win.length;
  const my = win.reduce((s, p) => s + p.y, 0) / win.length;
  let num = 0, den = 0;
  for (const p of win) { num += (p.t - mt) * (p.y - my); den += (p.t - mt) ** 2; }
  const cmPerHour = den > 0 ? Math.round((num / den) * 3_600_000 * 10) / 10 : 0;
  return { ...base, samples: win.length, cmPerHour, status: "ok" };
}

/**
 * Sensor threshold changes.
 * @param {ReturnType<typeof rateOfRise>} sensor
 * @param {{riseCmPerHour?: number, levelCm?: number | null}} [thresholds]
 * @returns {Change[]}
 */
export function sensorChanges(sensor, thresholds = {}) {
  /** @type {Change[]} */
  const out = [];
  if (sensor.status === "stale") out.push({ code: "sensor_stale", level: "notice", params: { ageMinutes: sensor.ageMinutes } });
  if (sensor.status === "ok" && sensor.cmPerHour !== null && sensor.cmPerHour >= (thresholds.riseCmPerHour ?? 10)) {
    out.push({ code: "water_rising_fast", level: "act_now", params: { cmPerHour: sensor.cmPerHour, latestCm: sensor.latestCm } });
  }
  if (thresholds.levelCm !== undefined && thresholds.levelCm !== null && sensor.latestCm !== null && sensor.latestCm >= thresholds.levelCm && sensor.status !== "insufficient") {
    out.push({ code: "water_above_threshold", level: "act_now", params: { latestCm: sensor.latestCm, thresholdCm: thresholds.levelCm } });
  }
  return out;
}

/**
 * Has the chosen destination become unusable in refreshed shelter facts?
 * @param {string | null} destinationId
 * @param {any} shelterFacts  readShelterFacts output facts.
 * @returns {Change[]}
 */
export function destinationChanges(destinationId, shelterFacts) {
  if (!destinationId) return [];
  const m = shelterFacts.matches.find((/** @type {any} */ x) => x.id === destinationId);
  if (!m) return [{ code: "destination_unavailable", level: "act_now", params: { id: destinationId, reason: "no longer listed as a match" } }];
  if (m.status === "full" || m.status === "closed") return [{ code: "destination_unavailable", level: "act_now", params: { id: destinationId, name: m.name, reason: `reported ${m.status}` } }];
  return [];
}

/**
 * Overall escalation from a list of changes.
 * @param {Change[]} changes
 * @returns {{level: "none" | "notice" | "act_now", prompts: Change[]}}
 */
export function assessEscalation(changes) {
  const prompts = changes.slice().sort((a, b) => (a.level === b.level ? 0 : a.level === "act_now" ? -1 : 1));
  const level = prompts.some((c) => c.level === "act_now") ? "act_now" : prompts.length ? "notice" : "none";
  return { level, prompts };
}

/**
 * Plain English for one change, for the hub to show at once.
 * @param {Change} c
 */
export function changeText(c) {
  const p = c.params;
  const demo = p.demo ? "DEMO DATA: " : "";
  switch (c.code) {
    case "new_alert": return `${demo}New ${p.severity} alert: ${p.event} from ${p.authority}. Check what it asks you to do.`;
    case "alert_escalated": return `${demo}${p.event} from ${p.authority} is now ${p.to}. Review your plan now.`;
    case "alert_ended": return `${p.event} from ${p.authority} is no longer listed. Confirm with ${p.authority} before changing plans.`;
    case "flood_rising": return `The river model now shows ${p.level} discharge. Model estimate, not a measurement.`;
    case "new_quake": return `New earthquake M${p.magnitude} about ${p.distanceKm} km away.${p.tsunamiFlag ? " Possible tsunami relevance: follow your tsunami warning service." : ""}`;
    case "coverage_lost": return "Official alerts could not be checked on the last refresh. Check official channels directly.";
    case "source_failed": return `A source failed on refresh: ${p.sources.join(", ")}.`;
    case "sensor_stale": return `The water sensor has not reported for ${p.ageMinutes} minutes.`;
    case "water_rising_fast": return `Water is rising about ${p.cmPerHour} cm per hour at the sensor. Be ready to leave.`;
    case "water_above_threshold": return `Water at the sensor is ${p.latestCm} cm, above the ${p.thresholdCm} cm alert level.`;
    case "destination_unavailable": return `Your destination${p.name ? ` ${p.name}` : ""} is ${p.reason}. Choose another shelter.`;
    default: return c.code;
  }
}
