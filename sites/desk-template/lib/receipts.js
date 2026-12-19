// receipts.js: consent receipts. One per consent decision, kept in the visitor's
// browser and exportable as JSON. A receipt records what was (or would have been) sent,
// to whom, and what was decided.

export const RECEIPT_DECISIONS = Object.freeze(["allowed", "declined", "auto_declined"]);
export const RECEIPTS_FORMAT = "lantern-consent-receipts";

/**
 * @typedef {object} ConsentReceipt
 * @property {1} version
 * @property {string} id  Content hash, so the same decision always has the same id.
 * @property {string} destinationOrigin  Origin or host the runtime named.
 * @property {string | null} destinationLabel
 * @property {string} exactSentence  The request text exactly as the runtime gave it.
 * @property {ReadonlyArray<Readonly<{name: string, precision: string | null}>>} fields  What it reveals (empty when it did not come from a plan).
 * @property {"allowed" | "declined" | "auto_declined"} decision
 * @property {string} reason
 * @property {string} timestamp  ISO UTC
 */

/**
 * 32-bit FNV-1a hash as 8 hex characters.
 * @param {string} s
 */
export function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Create a frozen receipt.
 * @param {{destinationOrigin: string, destinationLabel?: string | null, exactSentence: string,
 *   fields?: {name: string, precision?: string | null}[], decision: string, reason: string, timestamp: number | string}} input
 * @returns {ConsentReceipt}
 */
export function createReceipt(input) {
  if (!input || typeof input !== "object") throw new TypeError("receipt input required");
  if (typeof input.destinationOrigin !== "string" || !input.destinationOrigin) throw new TypeError("destinationOrigin required");
  if (typeof input.exactSentence !== "string") throw new TypeError("exactSentence must be a string");
  if (!RECEIPT_DECISIONS.includes(input.decision)) throw new TypeError(`decision must be one of ${RECEIPT_DECISIONS.join(", ")}`);
  const ms = typeof input.timestamp === "number" ? input.timestamp : Date.parse(String(input.timestamp));
  if (!Number.isFinite(ms)) throw new TypeError("timestamp required");
  const timestamp = new Date(ms).toISOString();
  const fields = (input.fields || []).map((f) => ({ name: String(f.name), precision: f.precision ? String(f.precision) : null }));
  const body = {
    destinationOrigin: input.destinationOrigin,
    destinationLabel: input.destinationLabel ?? null,
    exactSentence: input.exactSentence,
    fields,
    decision: /** @type {ConsentReceipt["decision"]} */ (input.decision),
    reason: String(input.reason || ""),
    timestamp,
  };
  const id = `rcpt-${fnv1a(JSON.stringify(body))}`;
  return Object.freeze({ version: 1, id, ...body, fields: Object.freeze(fields.map((f) => Object.freeze(f))) });
}

/**
 * Export receipts as a JSON document the visitor can save.
 * @param {ConsentReceipt[]} receipts
 * @param {number} now  epoch ms
 */
export function exportReceipts(receipts, now) {
  return JSON.stringify({ format: RECEIPTS_FORMAT, version: 1, exportedAt: new Date(now).toISOString(), receipts }, null, 2);
}

/**
 * Read an exported receipts document back. Never throws.
 * @param {string} json
 * @returns {{ok: true, receipts: ConsentReceipt[]} | {ok: false, reason: string}}
 */
export function parseReceipts(json) {
  let doc;
  try { doc = JSON.parse(json); } catch { return { ok: false, reason: "not JSON" }; }
  if (!doc || doc.format !== RECEIPTS_FORMAT || doc.version !== 1 || !Array.isArray(doc.receipts)) return { ok: false, reason: "not a Lantern receipts document" };
  const receipts = [];
  for (const r of doc.receipts) {
    try {
      const rebuilt = createReceipt(r);
      if (rebuilt.id !== r.id) return { ok: false, reason: `receipt ${String(r.id)} does not match its contents` };
      receipts.push(rebuilt);
    } catch (e) {
      return { ok: false, reason: `invalid receipt: ${/** @type {Error} */ (e).message}` };
    }
  }
  return { ok: true, receipts };
}
