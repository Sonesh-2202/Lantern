// POST /api/shelter-actions  {op: "hold", shelterId, partySize}  or  {op: "report", shelterId, reportType}
//
// DEMO writes. They are recorded in this server's memory only (server/store.js), so they last
// until the instance restarts. No real shelter is contacted. The page asks the visitor to confirm
// each one before it is sent.

import { randomUUID } from "node:crypto";
import { addHold, addReport, HOLD_MS, REPORT_MS } from "../server/store.js";
import { loadData, applyStore } from "./shelters.js";
import { REPORT_TYPES } from "../shared/shelter-actions.js";

const MAX_BODY = 2000;
const DEMO = "DEMO: recorded in this server's memory only. No real shelter has been contacted.";
const CACHE_NONE = { "Cache-Control": "no-store" };

/**
 * Apply one DEMO write.
 *
 * :param input: {body (parsed JSON), now, data}.
 * :return: The HTTP answer.
 */
export function buildAction({ body, now = Date.now(), data }) {
  const b = /** @type {any} */ (body || {});
  const shelter = data.shelters.find((s) => s.id === b.shelterId);
  if (!shelter) return refuse(404, "No shelter with that id in this desk's records.");
  if (b.op === "hold") {
    const n = b.partySize;
    if (!Number.isInteger(n) || n < 1 || n > 50) return refuse(400, "partySize must be a whole number from 1 to 50.");
    const { shelter: current } = applyStore(shelter, now);
    if (current.status !== "open") return refuse(409, `${shelter.name} is ${current.status}: no places can be held.`);
    if (current.capacity.available !== null && n > current.capacity.available) {
      return refuse(409, `Only ${current.capacity.available} places are free at ${shelter.name}.`);
    }
    const hold = { id: randomUUID(), shelterId: shelter.id, partySize: n, createdAt: now, expiresAt: now + HOLD_MS };
    addHold(hold);
    return ok({ holdId: hold.id, shelterId: shelter.id, shelterName: shelter.name, partySize: n, expiresAt: new Date(hold.expiresAt).toISOString() });
  }
  if (b.op === "report") {
    if (!REPORT_TYPES.includes(b.reportType)) return refuse(400, `reportType must be one of ${REPORT_TYPES.join(", ")}.`);
    const report = { id: randomUUID(), shelterId: shelter.id, reportType: b.reportType, at: now, expiresAt: now + REPORT_MS };
    addReport(report);
    return ok({ reportId: report.id, shelterId: shelter.id, shelterName: shelter.name, reportType: report.reportType, expiresAt: new Date(report.expiresAt).toISOString() });
  }
  return refuse(400, "op must be hold or report.");
}

/**
 * @param {Record<string, unknown>} fields
 * @returns {{status: number, body: any, headers: Record<string, string>}}
 */
function ok(fields) {
  return { status: 200, body: { ok: true, demo: true, note: DEMO, ...fields }, headers: CACHE_NONE };
}

/**
 * @param {number} status
 * @param {string} reason
 */
function refuse(status, reason) {
  return { status, body: { ok: false, demo: true, reason }, headers: CACHE_NONE };
}

/**
 * The Vercel Node function.
 * @param {any} req
 * @param {any} res
 */
export default async function handler(req, res) {
  let answer;
  if (req.method !== "POST") {
    answer = refuse(405, "POST only");
  } else {
    let raw = "";
    let tooLarge = false;
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > MAX_BODY) { tooLarge = true; break; }
    }
    if (tooLarge) answer = refuse(413, "The request is too large.");
    else {
      let body = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      answer = body === null ? refuse(400, "The body must be JSON.") : buildAction({ body, data: loadData() });
    }
  }
  res.statusCode = answer.status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [name, value] of Object.entries(answer.headers)) res.setHeader(name, value);
  res.end(JSON.stringify(answer.body));
}
