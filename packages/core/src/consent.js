// consent.js: the consent gate the hub installs as the runtime's engine.onConsent.
//
// The runtime calls engine.onConsent(info) before it contacts any other origin, with
// info = {kind, peerLabel, peerOrigin (a host), requestText, est}. The gate:
//   1. declines anything that is not a partner network call (kind "mcp" and others);
//   2. declines destinations that are not known desks;
//   3. declines a request text that is not identical (after trimming surrounding
//      whitespace) to an unused sentence planDisclosure produced for that desk;
//   4. otherwise asks the visitor, showing the full sentence and what it reveals;
//   5. never returns "always", which would make the runtime skip this hook for the
//      host until reload; a visitor's "always" counts as one "allow";
//   6. records a receipt for every decision, itself, without relying on the model.
// Each expected sentence can be used once.

import { createReceipt } from "./receipts.js";

/**
 * @typedef {{origin: string, type: string, label: string}} KnownDesk
 * @typedef {{kind?: string, peerLabel?: string, peerOrigin?: string, requestText?: string}} ConsentInfo
 * @typedef {object} ConsentView  What the hub's consent card shows.
 * @property {string} deskLabel
 * @property {string} deskOrigin
 * @property {string} capability
 * @property {string} sentence  The full text that will be sent.
 * @property {{name: string, text: string, precision: string | null}[]} reveals
 * @property {{field: string, reason: string}[]} withheld
 * @typedef {(view: ConsentView) => Promise<string> | string} AskVisitor
 */

/**
 * @param {string} origin
 * @returns {string | null}
 */
function hostOf(origin) {
  try { return new URL(origin).host; } catch { return null; }
}

/**
 * Create a consent gate.
 * @param {{desks: KnownDesk[], ask: AskVisitor, now?: () => number, ttlMs?: number,
 *   limit?: () => string | null,
 *   onReceipt?: (r: import("./receipts.js").ConsentReceipt) => void}} options
 *   limit: returns the reason a call may not run now (a budget), or null. Checked before the
 *   visitor is asked, so the card never offers a call that will not run.
 */
export function createConsentGate(options) {
  const now = options.now || (() => Date.now()); // default clock; tests inject one
  const ttlMs = options.ttlMs ?? 10 * 60 * 1000;
  /** @type {Map<string, KnownDesk>} host -> desk */
  const desks = new Map();
  for (const d of options.desks || []) {
    const host = hostOf(d.origin);
    if (host) desks.set(host, { origin: new URL(d.origin).origin, type: d.type, label: d.label });
  }
  /** @type {{host: string, sentence: string, plan: import("./disclosure.js").DisclosurePlan, expiresAt: number}[]} */
  let pending = [];
  /** @type {import("./receipts.js").ConsentReceipt[]} */
  const receipts = [];

  /**
   * @param {Parameters<typeof createReceipt>[0]} input
   */
  const record = (input) => {
    const receipt = createReceipt(input);
    receipts.push(receipt);
    try { options.onReceipt?.(receipt); } catch { /* storage failures must not change the decision */ }
    return receipt;
  };

  const expire = () => { const t = now(); pending = pending.filter((p) => p.expiresAt > t); };

  return {
    /**
     * Register a sentence the hub is about to let the model send.
     * @param {import("./disclosure.js").DisclosurePlan | {ok: false}} plan
     * @returns {{ok: true} | {ok: false, reason: string}}
     */
    expect(plan) {
      if (!plan || plan.ok !== true) return { ok: false, reason: "only a successful disclosure plan can be expected" };
      const host = hostOf(plan.destination.origin);
      const desk = host ? desks.get(host) : undefined;
      if (!host || !desk) return { ok: false, reason: `${plan.destination.origin} is not a known desk` };
      if (desk.origin !== plan.destination.origin || desk.type !== plan.destination.type) {
        return { ok: false, reason: `${plan.destination.origin} is a ${desk.type} desk, not ${plan.destination.type}` };
      }
      expire();
      pending.push({ host, sentence: plan.sentence.trim(), plan, expiresAt: now() + ttlMs });
      return { ok: true };
    },

    /**
     * The function to assign to engine.onConsent. Never resolves to "always".
     * @param {ConsentInfo} info
     * @returns {Promise<"allow" | "decline">}
     */
    async onConsent(info) {
      const text = typeof info?.requestText === "string" ? info.requestText : "";
      const host = typeof info?.peerOrigin === "string" ? info.peerOrigin : "";
      const desk = desks.get(host);
      /** @param {string} reason */
      const autoDecline = (reason) => {
        record({ destinationOrigin: desk?.origin || host || "(unknown)", destinationLabel: desk?.label ?? info?.peerLabel ?? null, exactSentence: text.slice(0, 500), decision: "auto_declined", reason, timestamp: now() });
        return /** @type {const} */ ("decline");
      };
      if (info?.kind !== "network") return autoDecline(`contact kind "${String(info?.kind)}" is not used by Lantern`);
      if (!desk) return autoDecline("destination is not a known desk");
      const stop = options.limit ? options.limit() : null;
      if (stop) return autoDecline(`not called: ${stop}`);
      expire();
      const index = pending.findIndex((p) => p.host === host && p.sentence === text.trim());
      if (index < 0) return autoDecline("request text does not match a sentence Lantern prepared for this desk");
      const [entry] = pending.splice(index, 1);
      const fields = entry.plan.fields.map((f) => ({ name: f.name, precision: f.precision ?? null }));
      /** @type {ConsentView} */
      const view = {
        deskLabel: desk.label,
        deskOrigin: desk.origin,
        capability: entry.plan.capability,
        sentence: entry.sentence,
        reveals: entry.plan.fields.map((f) => ({ name: f.name, text: f.text, precision: f.precision ?? null })),
        withheld: entry.plan.redactions.map((r) => ({ ...r })),
      };
      let answer;
      try { answer = await options.ask(view); } catch { answer = "decline"; }
      const allowed = answer === "allow" || answer === "always";
      record({
        destinationOrigin: desk.origin, destinationLabel: desk.label, exactSentence: text.slice(0, 500), fields,
        decision: allowed ? "allowed" : "declined",
        reason: allowed ? (answer === "always" ? "visitor allowed (always treated as once)" : "visitor allowed") : "visitor declined",
        timestamp: now(),
      });
      return allowed ? "allow" : "decline";
    },

    /** @returns {import("./receipts.js").ConsentReceipt[]} */
    receipts: () => receipts.slice(),
    /** Number of sentences still waiting to be sent. */
    pendingCount: () => { expire(); return pending.length; },
    /** Drop all expected sentences, for example at the start of a new turn. */
    clear: () => { pending = []; },
  };
}
