// DEMO store for holds and ground reports. It lives in this server instance's memory: a
// restart, or a second instance, does not see what the first one recorded. Real persistence
// (Upstash Redis, per docs/DEPLOY.md) is a Phase 7 item. Nothing here is a real reservation.

export const HOLD_MS = 2 * 3600_000;
export const REPORT_MS = 6 * 3600_000;
const MAX_ENTRIES = 1000;

/** @type {{id: string, shelterId: string, partySize: number, createdAt: number, expiresAt: number}[]} */
const holds = [];
/** @type {{id: string, shelterId: string, reportType: string, at: number, expiresAt: number}[]} */
const reports = [];

/**
 * Record a hold.
 * @param {{id: string, shelterId: string, partySize: number, createdAt: number, expiresAt: number}} hold
 */
export function addHold(hold) {
  holds.push(hold);
  if (holds.length > MAX_ENTRIES) holds.splice(0, holds.length - MAX_ENTRIES);
}

/**
 * Places held at a shelter now.
 * @param {string} shelterId
 * @param {number} now
 * @returns {number}
 */
export function holdCount(shelterId, now) {
  return holds.filter((h) => h.shelterId === shelterId && h.expiresAt > now).reduce((n, h) => n + h.partySize, 0);
}

/**
 * Record a ground report.
 * @param {{id: string, shelterId: string, reportType: string, at: number, expiresAt: number}} report
 */
export function addReport(report) {
  reports.push(report);
  if (reports.length > MAX_ENTRIES) reports.splice(0, reports.length - MAX_ENTRIES);
}

/**
 * Live ground reports for a shelter.
 * @param {string} shelterId
 * @param {number} now
 */
export function reportsFor(shelterId, now) {
  return reports.filter((r) => r.shelterId === shelterId && r.expiresAt > now);
}
