// freshness.js: timestamps and data age. Every fact Lantern shows carries one.

/**
 * Parse a timestamp (ISO string or epoch milliseconds) to an ISO UTC string, or null.
 * @param {unknown} v
 * @returns {string | null}
 */
export function toIso(v) {
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v).toISOString();
  if (typeof v !== "string" || !v.trim() || v.length > 64) return null;
  const ms = Date.parse(v.trim());
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * @param {unknown} v
 * @returns {number | null} epoch ms
 */
export function toMs(v) {
  const iso = toIso(v);
  return iso ? Date.parse(iso) : null;
}

/**
 * @typedef {object} Freshness
 * @property {string | null} updatedAt
 * @property {number | null} ageHours
 * @property {"fresh" | "stale" | "very_stale" | "unknown"} status
 */

/**
 * How old a record is. A missing or future-dated timestamp counts as unknown.
 * @param {unknown} lastUpdated
 * @param {number} now  epoch ms
 * @param {{staleAfterHours?: number, veryStaleAfterHours?: number}} [options]
 * @returns {Freshness}
 */
export function freshness(lastUpdated, now, options = {}) {
  const staleAfter = options.staleAfterHours ?? 24;
  const veryStaleAfter = options.veryStaleAfterHours ?? 72;
  const updatedAt = toIso(lastUpdated);
  if (!updatedAt) return { updatedAt: null, ageHours: null, status: "unknown" };
  const ageHours = (now - Date.parse(updatedAt)) / 3_600_000;
  // Allow 10 minutes of clock skew; anything further in the future is not trusted.
  if (ageHours < -1 / 6) return { updatedAt, ageHours: null, status: "unknown" };
  const age = Math.max(0, ageHours);
  const status = age > veryStaleAfter ? "very_stale" : age > staleAfter ? "stale" : "fresh";
  return { updatedAt, ageHours: Math.round(age * 10) / 10, status };
}

/**
 * Short human age, such as "45 min", "3 h" or "2 days".
 * @param {number | null} hours
 */
export function formatAge(hours) {
  if (hours === null || !Number.isFinite(hours)) return "unknown age";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}
