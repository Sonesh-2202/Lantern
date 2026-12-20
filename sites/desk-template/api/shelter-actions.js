// POST /api/shelter-actions  {op: "hold", shelterId, partySize}  or  {op: "report", shelterId, reportType}
//
// DEMO writes. They go to the DEMO store (server/store.js): Upstash Redis when it is configured, and
// this server's memory otherwise. Every answer says which one it used (storage). Each record expires
// by itself. No real shelter is contacted. The page asks the visitor to confirm each one before it is sent.
import { randomUUID } from "node:crypto";
import { defaultStore, HOLD_MS, REPORT_MS, STORAGE_MEMORY } from "../server/store.js";
import { loadData, applyStore } from "./shelters.js";
import { REPORT_TYPES } from "../shared/shelter-actions.js";

const MAX_BODY = 2000;
const CACHE_NONE = { "Cache-Control": "no-store" };

/**
 * The DEMO note for an answer. The memory fallback is named as such, so it is never mistaken for shared storage.
 * @param {ReturnType<typeof defaultStore>} store
 */
function demoNote(store) {
  return store.kind === STORAGE_MEMORY
    ? "DEMO: kept in this server's memory only, and lost on restart. No real shelter has been contacted."
    : "DEMO: kept in the DEMO store, and it expires on its own. No real shelter has been contacted.";
}

const holdLocks = new Map();
/**
 * Serialize hold checks per shelterId within one instance so concurrent holds cannot overbook.
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withHoldLock(key, fn) {
  const prev = holdLocks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  holdLocks.set(key, prev.then(() => next));
  await prev;
  try { return await fn(); } finally {
    release();
    if (holdLocks.get(key) === next) holdLocks.delete(key);
  }
}

/**
 * Apply one DEMO write.
 *
 * :param input: {body (parsed JSON), now, data, store}.
 * :return: The HTTP answer.
 */
export async function buildAction({ body, now = Date.now(), data, store = defaultStore() }) {
  const b = /** @type {any} */ (body || {});
  const shelter = data.shelters.find((s) => s.id === b.shelterId);
  if (!shelter) return refuse(404, "No shelter with that id in this desk's records.");
  if (b.op === "hold") {
    const n = b.partySize;
    if (!Number.isInteger(n) || n < 1 || n > 50) return refuse(400, "partySize must be a whole number from 1 to 50.");
    return withHoldLock(shelter.id, async () => {
      let record;
      try {
        record = (await store.readDemo([shelter.id], now)).get(shelter.id);
      } catch (error) {
        console.error("lantern-shelter-desk: store read failed", error);
        return refuse(503, "The DEMO store could not be read, so no hold was recorded.");
      }
      const { shelter: current } = applyStore(shelter, now, record);
      if (current.status !== "open") return refuse(409, `${shelter.name} is ${current.status}: no places can be held.`);
      if (current.capacity.available !== null && n > current.capacity.available) {
        return refuse(409, `Only ${current.capacity.available} places are free at ${shelter.name}.`);
      }
      const hold = { id: randomUUID(), shelterId: shelter.id, partySize: n, createdAt: now, expiresAt: now + HOLD_MS };
      try {
        await store.addHold(hold);
      } catch (error) {
        console.error("lantern-shelter-desk: store write failed", error);
        return refuse(503, "The DEMO store could not be reached, so no hold was recorded.");
      }
      return ok(store, { holdId: hold.id, shelterId: shelter.id, shelterName: shelter.name, partySize: n, expiresAt: new Date(hold.expiresAt).toISOString() });
    });
  }
  if (b.op === "report") {
    if (!REPORT_TYPES.includes(b.reportType)) return refuse(400, `reportType must be one of ${REPORT_TYPES.join(", ")}.`);
    const report = { id: randomUUID(), shelterId: shelter.id, reportType: b.reportType, at: now, expiresAt: now + REPORT_MS };
    try {
      await store.addReport(report);
    } catch (error) {
      console.error("lantern-shelter-desk: store write failed", error);
      return refuse(503, "The DEMO store could not be reached, so no report was recorded.");
    }
    return ok(store, { reportId: report.id, shelterId: shelter.id, shelterName: shelter.name, reportType: report.reportType, expiresAt: new Date(report.expiresAt).toISOString() });
  }
  return refuse(400, "op must be hold or report.");
}

/**
 * @param {ReturnType<typeof defaultStore>} store
 * @param {Record<string, unknown>} fields
 * @returns {{status: number, body: any, headers: Record<string, string>}}
 */
function ok(store, fields) {
  return {
    status: 200,
    body: { ok: true, demo: true, storage: store.kind, note: demoNote(store), ...fields },
    headers: { ...CACHE_NONE, "X-Lantern-Demo-Store": store.kind },
  };
}

/**
 * @param {number} status
 * @param {string} reason
 */
function refuse(status, reason) {
  return { status, body: { ok: false, demo: true, reason }, headers: CACHE_NONE };
}

/** @param {any} req */
function isSameOriginPost(req) {
  const origin = req.headers?.origin || req.headers?.Origin;
  if (!origin) return true;
  const host = req.headers?.host || req.headers?.Host;
  if (!host) return false;
  try { return new URL(String(origin)).host === String(host); } catch { return false; }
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
  } else if (!isSameOriginPost(req)) {
    answer = refuse(403, "Cross-origin requests are not allowed.");
  } else if (req.headers?.["content-type"] && !String(req.headers["content-type"]).toLowerCase().includes("application/json")) {
    answer = refuse(415, "Content-Type must be application/json.");
  } else {
    /** @type {Buffer[]} */
    const chunks = [];
    let bytes = 0;
    let tooLarge = false;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      bytes += buf.byteLength;
      if (bytes > MAX_BODY) { tooLarge = true; break; }
      chunks.push(buf);
    }
    if (tooLarge) answer = refuse(413, "The request is too large.");
    else {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { body = null; }
      answer = body === null ? refuse(400, "The body must be JSON.") : await buildAction({ body, data: loadData() });
    }
  }
  res.statusCode = answer.status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [name, value] of Object.entries(answer.headers)) res.setHeader(name, value);
  res.end(JSON.stringify(answer.body));
}
