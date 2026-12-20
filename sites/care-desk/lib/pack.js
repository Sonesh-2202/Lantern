// pack.js: the plan pack. A one-page printable plan and an offline JSON pack, both made
// from the same data contract. Nothing leaves the device here: the hub's export action (a
// later phase) calls these functions after the visitor confirms, because the pack contains
// household details.
//
// Every pack says when it was prepared and that it may be out of date. The contract is
// versioned; the fields are described in docs/ARCHITECTURE.md ("Plan pack").

import { tr, expand, planLanguage } from "./i18n.js";
import { templateText, goBagLines, fmtDay, fmtTime, fmtKm } from "./plan.js";
import { functionalSummary } from "./household.js";

export const PLAN_PACK_VERSION = 1;
export const PLAN_PACK_KIND = "lantern-plan-pack";

/**
 * Escape text for HTML. Every string from a feed or the household goes through this.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The data contract for a plan pack. Pure: no I/O, no randomness.
 * @param {{plan: import("./plan.js").Plan, household: import("./household.js").Household}} input
 */
export function buildPlanPack({ plan, household }) {
  const L = planLanguage(plan.textLanguage);
  const tz = plan.timeZone;
  const stamp = (/** @type {string} */ iso) => `${fmtDay(iso, tz, L)} ${fmtTime(iso, tz)}`;
  const summary = functionalSummary(household);
  const checkinIds = new Set(household.checkin.contactIds);
  const route = plan.route;
  return {
    kind: PLAN_PACK_KIND,
    version: PLAN_PACK_VERSION,
    language: L,
    timeZone: tz,
    preparedAt: plan.createdAt,
    preparedAtText: stamp(plan.createdAt),
    notice: tr(L, "pack.prepared", { when: stamp(plan.createdAt) }),
    drill: plan.drill,
    includesDemoData: plan.includesDemoData,
    includesDrillData: plan.includesDrillData,
    textReview: plan.textReview,
    alertText: plan.alertText.map((t) => ({ ...t })),
    attribution: plan.attribution.slice(),
    emergencyNumber: plan.emergencyNumber,
    household: {
      people: summary.people,
      worstMobility: summary.worstMobility,
      powerDependent: summary.powerDependent > 0,
      pets: summary.petCount,
    },
    contacts: household.contacts
      .filter((c) => checkinIds.has(c.id))
      .map((c) => ({ name: c.name, channel: c.channel, value: c.value })),
    leaveBy: route
      ? {
        status: route.status,
        at: route.leaveBy,
        atText: route.leaveBy ? stamp(route.leaveBy) : null,
        assumptions: route.assumptionKeys.map((a) => expand(L, a.key, a.params)),
        unknowns: route.unknownKeys.map((u) => expand(L, u.key, u.params)),
      }
      : null,
    destination: plan.destination
      ? { name: plan.destination.name, distanceKm: plan.destination.distanceKm, flags: plan.destination.flags.slice() }
      : null,
    goBag: goBagLines(plan, L),
    sources: plan.sources.map((s) => ({ name: s.name, kind: s.kind, checkedAt: s.fetchedAt, checkedAtText: s.fetchedAt ? stamp(s.fetchedAt) : null, verified: s.verified })),
    text: templateText(plan, L),
  };
}

/**
 * The printable page: one self-contained HTML document. Styling is minimal; the front end
 * phase restyles it. No external resources.
 * @param {ReturnType<typeof buildPlanPack>} pack
 * @returns {string}
 */
export function renderPlanPackHtml(pack) {
  const L = pack.language;
  const T = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ params = {}) => escapeHtml(tr(L, key, params));
  const banners = [];
  if (pack.drill || pack.includesDrillData) banners.push(`<p class="banner drill">${T("pack.drill")}</p>`);
  if (pack.includesDemoData) banners.push(`<p class="banner demo">${T("pack.demo")}</p>`);
  if (pack.textReview && pack.textReview.status === "unreviewed") banners.push(`<p class="banner review">${T("review.unreviewed")}</p>`);

  const leave = pack.leaveBy
    ? `<p>${pack.leaveBy.status === "late" ? T("warn.maybeTooLate", { name: pack.destination?.name || "" }) : pack.leaveBy.status === "needs_transport" ? T("warn.needsTransport", { number: pack.emergencyNumber }) : pack.leaveBy.at ? T("pack.leaveByLine", { time: pack.leaveBy.atText }) : T("pack.noLeaveBy")}</p>
       <h3>${T("pack.assumptions")}</h3><ul>${pack.leaveBy.assumptions.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
       <h3>${T("pack.unknowns")}</h3><ul>${pack.leaveBy.unknowns.map((u) => `<li>${escapeHtml(u)}</li>`).join("")}</ul>`
    : `<p>${T("pack.noLeaveBy")}</p>`;

  const shelter = pack.destination
    ? `<p><strong>${escapeHtml(pack.destination.name)}</strong>${pack.destination.distanceKm !== null ? `, ${T("pack.distance", { km: fmtKm(pack.destination.distanceKm) })}` : ""}</p>
       ${pack.destination.flags.length ? `<ul>${pack.destination.flags.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>` : ""}`
    : `<p>${T("pack.noShelter")}</p>`;

  const contacts = pack.contacts.length
    ? `<ul>${pack.contacts.map((c) => `<li>${escapeHtml(c.name)}: ${escapeHtml(c.value)}</li>`).join("")}</ul>`
    : `<p>${T("pack.noContacts")}</p>`;

  const sources = pack.sources.map((s) => `<li>${escapeHtml(s.name)}${s.checkedAtText ? `, ${T("src.checked", { when: s.checkedAtText }).replace(/^, /, "")}` : ""}</li>`).join("");

  const attribution = pack.attribution.length ? `<p class="attribution">${T("pack.attribution")}: ${escapeHtml(pack.attribution.join("; "))}. <a href="https://www.openstreetmap.org/copyright">openstreetmap.org/copyright</a></p>` : "";
  const household = tr(L, "pack.householdLine", {
    people: pack.household.people,
    mobility: tr(L, `mob.${pack.household.worstMobility}`),
    power: tr(L, pack.household.powerDependent ? "pack.yes" : "pack.no"),
    pets: pack.household.pets ? pack.household.pets : tr(L, "pack.none"),
  });

  return `<!doctype html>
<html lang="${escapeHtml(L)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${T("pack.title")}</title>
<style>
@page { size: A4; margin: 12mm; }
body { font-family: system-ui, sans-serif; font-size: 11pt; line-height: 1.35; color: #000; background: #fff; max-width: 180mm; margin: 0 auto; }
h1 { font-size: 16pt; margin: 4pt 0; }
h2 { font-size: 12.5pt; margin: 10pt 0 3pt; border-bottom: 1px solid #000; }
h3 { font-size: 11pt; margin: 6pt 0 2pt; }
.banner { border: 2px solid #000; padding: 3pt 6pt; font-weight: bold; }
.notice { font-weight: bold; }
pre { white-space: pre-wrap; font-family: inherit; font-size: 9.5pt; }
.attribution { font-size: 9pt; }
@media print { a { color: #000; } }
</style>
</head>
<body>
${banners.join("\n")}
<header>
<h1>${T("pack.title")}</h1>
<p class="notice">${escapeHtml(pack.notice)}</p>
</header>
<section><h2>${T("pack.household")}</h2><p>${escapeHtml(household)}</p></section>
<section><h2>${T("pack.leaveBy")}</h2>${leave}</section>
<section><h2>${T("pack.shelter")}</h2>${shelter}</section>
<section><h2>${T("pack.contacts")}</h2><p>${T("pack.emergency", { number: pack.emergencyNumber })}</p>${contacts}</section>
<section><h2>${T("pack.goBag")}</h2><ul>${pack.goBag.map((g) => `<li>${escapeHtml(g)}</li>`).join("")}</ul></section>
<section><h2>${T("pack.sources")}</h2><ul>${sources}</ul></section>
<section><h2>${T("pack.warnings")} / ${T("pack.steps")}</h2><pre>${escapeHtml(pack.text)}</pre></section>
<footer>
<p>${T("pack.offline")}</p>
${attribution}
</footer>
</body>
</html>
`;
}

/**
 * Both outputs at once. The JSON is the offline pack; the HTML prints.
 * @param {{plan: import("./plan.js").Plan, household: import("./household.js").Household}} input
 * @returns {{contract: ReturnType<typeof buildPlanPack>, html: string, json: string}}
 */
export function planPackFiles(input) {
  const contract = buildPlanPack(input);
  return { contract, html: renderPlanPackHtml(contract), json: `${JSON.stringify(contract, null, 2)}\n` };
}
