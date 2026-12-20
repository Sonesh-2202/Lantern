// dispatch.js: one-tap check-in. Builds a short status message from the plan and
// ready-to-open sms: and mailto: links plus a Web Share payload. Nothing is sent here:
// the hub shows the links after the visitor confirms, and the visitor's own device sends.
// The message holds no names, health details or addresses, only status, destination,
// time and the reason (the official alert).

import { fmtTime } from "./plan.js";

export const CHECKIN_STATUSES = Object.freeze(["leaving", "arrived", "staying", "need_help"]);
export const MAX_MESSAGE = 300;

const PHONE_RE = /^\+?[0-9]{6,15}$/;
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}$/;

/**
 * @param {string} v
 * @returns {string | null}
 */
export function normalisePhone(v) {
  const s = String(v).replace(/[\s().-]/g, "");
  return PHONE_RE.test(s) ? s : null;
}

/**
 * @param {{household: import("./household.js").Household, plan: import("./plan.js").Plan, status: string,
 *   etaMinutes?: number | null, now: number, contactIds?: string[]}} input
 * @returns {{ok: true, message: string, payloads: {contactId: string, channel: "sms" | "email", href: string}[],
 *   share: {title: string, text: string}, skipped: {contactId: string, reason: string}[]} | {ok: false, reason: string}}
 */
export function prepareCheckin(input) {
  const { household, plan, status, now } = input;
  if (!CHECKIN_STATUSES.includes(status)) return { ok: false, reason: `status must be one of ${CHECKIN_STATUSES.join(", ")}` };
  const ids = input.contactIds ?? household.checkin.contactIds;
  if (!ids.length) return { ok: false, reason: "No check-in contacts are set in the vault." };

  const dest = plan.destination;
  const eta = Number.isFinite(input.etaMinutes) && /** @type {number} */ (input.etaMinutes) > 0 ? Math.round(/** @type {number} */ (input.etaMinutes)) : null;
  const time = fmtTime(new Date(now).toISOString(), plan.timeZone);
  const head = `Lantern check-in ${time}:`;
  const body = {
    leaving: dest ? `We are leaving for ${dest.name}${eta ? `, about ${eta} min away` : ""}.` : "We are leaving now.",
    arrived: dest ? `We have arrived at ${dest.name}.` : "We have arrived somewhere safer.",
    staying: "We are staying where we are for now.",
    need_help: `We need help. Please call us. If you cannot reach us, call ${plan.emergencyNumber}.`,
  }[/** @type {"leaving"} */ (status)];
  const alert = plan.warnings.find((w) => w.code === "official_alert");
  const isDrill = Boolean(plan.drill || plan.includesDrillData);
  const marker = isDrill ? "DRILL: " : plan.includesDemoData ? "DEMO DATA: " : "";
  const reason = alert ? ` Reason: ${alert.params.demo ? "DEMO DATA practice alert" : `${alert.params.event} from ${alert.params.authority}`}.` : "";
  let message = `${head} ${body}${reason}`;
  // Preserve DRILL / DEMO DATA even when the full message exceeds MAX_MESSAGE.
  if (message.length > MAX_MESSAGE) {
    const keep = `${head} ${marker}`.trimEnd();
    const room = Math.max(0, MAX_MESSAGE - keep.length - 1);
    message = `${keep} ${body.slice(0, Math.max(0, room - 1)).trimEnd()}…`.slice(0, MAX_MESSAGE);
  } else if (isDrill && !message.includes("DRILL")) {
    message = `${head} DRILL: ${body}${reason}`.slice(0, MAX_MESSAGE);
  }

  const payloads = [];
  const skipped = [];
  for (const id of ids) {
    const c = household.contacts.find((x) => x.id === id);
    if (!c) { skipped.push({ contactId: id, reason: "no such contact" }); continue; }
    if (c.channel === "sms") {
      const phone = normalisePhone(c.value);
      if (!phone) { skipped.push({ contactId: id, reason: "not a valid phone number" }); continue; }
      payloads.push({ contactId: id, channel: /** @type {const} */ ("sms"), href: `sms:${phone}?body=${encodeURIComponent(message)}` });
    } else {
      if (!EMAIL_RE.test(c.value)) { skipped.push({ contactId: id, reason: "not a valid email address" }); continue; }
      payloads.push({ contactId: id, channel: /** @type {const} */ ("email"), href: `mailto:${encodeURIComponent(c.value).replace(/%40/g, "@")}?subject=${encodeURIComponent("Lantern check-in")}&body=${encodeURIComponent(message)}` });
    }
  }
  return { ok: true, message, payloads, share: { title: "Lantern check-in", text: message }, skipped };
}
