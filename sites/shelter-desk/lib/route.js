// route.js: a transparent time-to-leave estimate. Every number comes with the
// assumption behind it and an uncertainty band. Missing inputs give "unknown",
// never a guess. Straight-line distance is converted to a road estimate with a
// detour factor, because Lantern has no routing engine.
//
// Each assumption and unknown is stored twice: as an English sentence (assumptions,
// unknowns) and as a key with parameters (assumptionKeys, unknownKeys), so plan.js can
// render it in any plan language.

import { haversineKm, isLatLon } from "./geo.js";
import { toMs } from "./freshness.js";
import { expand } from "./i18n.js";

/** Speeds in km/h as [low, mid, high]. Driving speeds assume disrupted traffic. */
export const SPEEDS = Object.freeze({
  walk: [3.5, 4.5, 5.5],
  walk_limited: [1.5, 2.5, 3.5],
  wheelchair: [2.0, 3.0, 4.0],
  drive: [12, 25, 40],
});
export const DETOUR_FACTOR = Object.freeze({ low: 1.2, mid: 1.4, high: 1.8 });

/**
 * @typedef {{key: string, params: Record<string, unknown>}} TextKey
 * @typedef {object} RouteEstimate
 * @property {"ok" | "unknown" | "late" | "needs_transport"} status
 * @property {string} mode
 * @property {number | null} straightLineKm
 * @property {{low: number, mid: number, high: number} | null} travelMinutes
 * @property {number} prepMinutes
 * @property {number} bufferMinutes
 * @property {string | null} leaveBy  ISO time to leave so the slow case still arrives before onset.
 * @property {number | null} minutesUntilLeaveBy
 * @property {string[]} assumptions  English.
 * @property {string[]} unknowns  English.
 * @property {TextKey[]} assumptionKeys
 * @property {TextKey[]} unknownKeys
 */

/**
 * Estimate when to leave.
 * @param {{from?: import("./geo.js").LatLon | null, to?: import("./geo.js").LatLon | null, straightLineKm?: number | null,
 *   originUncertaintyKm?: number, mode?: "walk" | "drive" | "unknown", mobility?: "full" | "limited" | "wheelchair" | "bedbound",
 *   prepMinutes?: number, bufferMinutes?: number, hazardOnset?: string | null, roadBlocked?: boolean, now: number}} input
 * @returns {RouteEstimate}
 */
export function estimateTimeToLeave(input) {
  /** @type {string[]} */
  const assumptions = [];
  /** @type {string[]} */
  const unknowns = [];
  /** @type {TextKey[]} */
  const assumptionKeys = [];
  /** @type {TextKey[]} */
  const unknownKeys = [];
  /** @param {string} key @param {Record<string, unknown>} [params] */
  const assume = (key, params = {}) => { assumptionKeys.push({ key, params }); assumptions.push(expand("en", key, params)); };
  /** @param {string} key */
  const unknown = (key) => { unknownKeys.push({ key, params: {} }); unknowns.push(expand("en", key)); };

  const prepMinutes = Number.isFinite(input.prepMinutes) ? Math.max(0, /** @type {number} */ (input.prepMinutes)) : 15;
  const bufferMinutes = Number.isFinite(input.bufferMinutes) ? Math.max(0, /** @type {number} */ (input.bufferMinutes)) : 30;
  if (!Number.isFinite(input.prepMinutes)) assume("assume.prep");
  if (!Number.isFinite(input.bufferMinutes)) assume("assume.margin");
  const mobility = input.mobility || "full";

  let km = Number.isFinite(input.straightLineKm) && /** @type {number} */ (input.straightLineKm) >= 0 ? /** @type {number} */ (input.straightLineKm) : null;
  if (km === null && isLatLon(input.from) && isLatLon(input.to)) km = haversineKm(/** @type {any} */ (input.from), /** @type {any} */ (input.to));
  if (km !== null) km = Math.round(km * 10) / 10;

  const mode = input.mode || "unknown";
  /** @type {RouteEstimate} */
  const base = { status: "unknown", mode, straightLineKm: km, travelMinutes: null, prepMinutes, bufferMinutes, leaveBy: null, minutesUntilLeaveBy: null, assumptions, unknowns, assumptionKeys, unknownKeys };
  if (km === null) { unknown("unk.distance"); return base; }
  if (mode === "unknown") { unknown("unk.travel"); return base; }
  if (mode === "walk" && mobility === "bedbound") {
    unknown("unk.transport");
    return { ...base, status: "needs_transport" };
  }

  const speedKey = mode === "drive" ? "drive" : mobility === "wheelchair" ? "wheelchair" : mobility === "limited" ? "walk_limited" : "walk";
  const [vLow, vMid, vHigh] = SPEEDS[speedKey];
  assume("assume.speed", { modeKey: `speed.${speedKey}`, low: vLow, high: vHigh });
  assume("assume.detour", { low: DETOUR_FACTOR.low, high: DETOUR_FACTOR.high, km });
  const unc = Number.isFinite(input.originUncertaintyKm) && /** @type {number} */ (input.originUncertaintyKm) > 0 ? /** @type {number} */ (input.originUncertaintyKm) : 0;
  if (unc > 0) assume("assume.uncertainty", { km: unc });
  const kmLow = Math.max(0, km - unc) * DETOUR_FACTOR.low;
  const kmMid = km * DETOUR_FACTOR.mid;
  const kmHigh = (km + unc) * DETOUR_FACTOR.high * (input.roadBlocked ? 1.5 : 1);
  if (input.roadBlocked) assume("assume.blocked");
  const travelMinutes = {
    low: Math.round((kmLow / vHigh) * 60),
    mid: Math.round((kmMid / vMid) * 60),
    high: Math.round((kmHigh / vLow) * 60),
  };

  const onset = toMs(input.hazardOnset);
  if (onset === null || !Number.isFinite(input.now)) {
    if (onset === null) unknown("unk.onset");
    return { ...base, status: onset === null ? "ok" : "unknown", travelMinutes };
  }
  const leaveByMs = onset - (travelMinutes.high + bufferMinutes) * 60_000;
  const minutesUntilLeaveBy = Math.round((leaveByMs - input.now) / 60_000);
  return {
    ...base,
    status: minutesUntilLeaveBy - prepMinutes < 0 ? "late" : "ok",
    travelMinutes,
    leaveBy: new Date(Math.floor(leaveByMs / 60_000) * 60_000).toISOString(),
    minutesUntilLeaveBy,
  };
}
