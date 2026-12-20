// DEMO store for holds and ground reports. Each record expires by itself:
//   - a hold lasts HOLD_MS (2 hours), a ground report REPORT_MS (6 hours);
//   - in Redis, each record is a sorted-set member scored by its expiry time, and the key itself
//     expires at the same time as its newest record, so nothing is kept after its window.
//
// Storage is Upstash Redis, through its REST API, when UPSTASH_REDIS_REST_URL and
// UPSTASH_REDIS_REST_TOKEN are both set. When either is missing, the store runs in memory. That mode
// is flagged in every answer (storage: "memory-fallback"): it lasts until this instance restarts,
// and two instances do not share it. Nothing here is a real reservation or report.
//
// Every method is async. A read or write that cannot reach Redis throws. The caller then refuses
// the write, and marks a read as unavailable. It never treats a failed read as "no holds".

export const HOLD_MS = 2 * 3600_000;
export const REPORT_MS = 6 * 3600_000;
export const STORAGE_UPSTASH = "upstash";
export const STORAGE_MEMORY = "memory-fallback";
export const MEMORY_WARNING = "Upstash is not configured (UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not both set). Holds and reports are kept in this server's memory only, and are lost when it restarts.";

const MAX_MEMORY_ENTRIES = 1000;
const TIMEOUT_MS = 8000;

/**
 * @typedef {{id: string, shelterId: string, partySize: number, createdAt: number, expiresAt: number}} Hold
 * @typedef {{id: string, shelterId: string, reportType: string, at: number, expiresAt: number}} Report
 * @typedef {{holds: Hold[], reports: Report[]}} DemoRecord
 */

/**
 * Keys in Redis. Shelter ids come from the desk's own data, and are encoded anyway.
 * @param {string} kind
 * @param {string} shelterId
 */
const keyFor = (kind, shelterId) => `lantern:demo:${kind}:${encodeURIComponent(shelterId)}`;

/**
 * Parse stored members. A member that does not parse is dropped, not guessed at.
 * @param {unknown} list
 * @returns {any[]}
 */
function parseMembers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    try { out.push(JSON.parse(String(item))); } catch { /* dropped */ }
  }
  return out;
}

/**
 * The store. Pass `env` and `fetchImpl` in tests. Production reads process.env.
 * @param {{env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, now?: () => number}} [options]
 */
export function createStore(options = {}) {
  const env = options.env || {};
  const fetchImpl = options.fetchImpl || fetch;
  const clock = options.now || (() => Date.now());
  const url = String(env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || "");
  const upstash = url !== "" && token !== "";

  if (upstash) {
    /**
     * Run commands in one request. Throws if Redis cannot be reached or refuses a command.
     * @param {(string | number)[][]} commands
     * @returns {Promise<unknown[]>}
     */
    const pipeline = async (commands) => {
      const response = await fetchImpl(`${url}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`the DEMO store answered ${response.status}`);
      const out = await response.json();
      if (!Array.isArray(out) || out.length !== commands.length) throw new Error("the DEMO store answered in an unexpected form");
      for (const item of out) if (item && item.error) throw new Error("the DEMO store refused a command");
      return out.map((item) => item.result);
    };
    return {
      kind: STORAGE_UPSTASH,
      warning: null,
      /** @param {Hold} hold */
      async addHold(hold) {
        const key = keyFor("holds", hold.shelterId);
        const now = clock();
        await pipeline([
          ["ZREMRANGEBYSCORE", key, "-inf", String(now)],
          ["ZADD", key, String(hold.expiresAt), JSON.stringify(hold)],
          ["EXPIRE", key, String(Math.ceil(HOLD_MS / 1000))],
        ]);
      },
      /** @param {Report} report */
      async addReport(report) {
        const key = keyFor("reports", report.shelterId);
        const now = clock();
        await pipeline([
          ["ZREMRANGEBYSCORE", key, "-inf", String(now)],
          ["ZADD", key, String(report.expiresAt), JSON.stringify(report)],
          ["EXPIRE", key, String(Math.ceil(REPORT_MS / 1000))],
        ]);
      },
      /**
       * The live records for several shelters, in one request.
       * @param {string[]} shelterIds
       * @param {number} now
       * @returns {Promise<Map<string, DemoRecord>>}
       */
      async readDemo(shelterIds, now) {
        /** @type {Map<string, DemoRecord>} */
        const out = new Map();
        if (shelterIds.length === 0) return out;
        const commands = shelterIds.flatMap((id) => [
          ["ZRANGEBYSCORE", keyFor("holds", id), `(${now}`, "+inf"],
          ["ZRANGEBYSCORE", keyFor("reports", id), `(${now}`, "+inf"],
        ]);
        const results = await pipeline(commands);
        shelterIds.forEach((id, i) => out.set(id, { holds: parseMembers(results[2 * i]), reports: parseMembers(results[2 * i + 1]) }));
        return out;
      },
    };
  }

  /** @type {Map<string, {holds: Hold[], reports: Report[]}>} */
  const memory = new Map();
  /** @param {string} shelterId */
  const slot = (shelterId) => {
    if (!memory.has(shelterId)) memory.set(shelterId, { holds: [], reports: [] });
    return /** @type {{holds: Hold[], reports: Report[]}} */ (memory.get(shelterId));
  };
  return {
    kind: STORAGE_MEMORY,
    warning: MEMORY_WARNING,
    /** @param {Hold} hold */
    async addHold(hold) {
      const list = slot(hold.shelterId).holds;
      const now = clock();
      const kept = list.filter((h) => h.expiresAt > now);
      kept.push(hold);
      slot(hold.shelterId).holds = kept.length > MAX_MEMORY_ENTRIES ? kept.slice(kept.length - MAX_MEMORY_ENTRIES) : kept;
    },
    /** @param {Report} report */
    async addReport(report) {
      const list = slot(report.shelterId).reports;
      const now = clock();
      const kept = list.filter((r) => r.expiresAt > now);
      kept.push(report);
      slot(report.shelterId).reports = kept.length > MAX_MEMORY_ENTRIES ? kept.slice(kept.length - MAX_MEMORY_ENTRIES) : kept;
    },
    /**
     * @param {string[]} shelterIds
     * @param {number} now
     * @returns {Promise<Map<string, DemoRecord>>}
     */
    async readDemo(shelterIds, now) {
      /** @type {Map<string, DemoRecord>} */
      const out = new Map();
      for (const id of shelterIds) {
        const s = slot(id);
        out.set(id, { holds: s.holds.filter((h) => h.expiresAt > now), reports: s.reports.filter((r) => r.expiresAt > now) });
      }
      return out;
    },
  };
}

/** The store for this server, from the environment. Created once per instance. */
let shared = null;
/** @returns {ReturnType<typeof createStore>} */
export function defaultStore() {
  if (!shared) {
    shared = createStore({ env: typeof process !== "undefined" ? process.env : {} });
    if (shared.warning) console.warn(`lantern-shelter-desk: ${shared.warning}`);
  }
  return shared;
}

/**
 * Holds, in people, that are still live in one record.
 * @param {DemoRecord | undefined} record
 * @param {number} now
 */
export function heldPlaces(record, now) {
  return (record ? record.holds : []).filter((h) => h.expiresAt > now).reduce((n, h) => n + h.partySize, 0);
}
