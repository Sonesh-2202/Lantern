// drill.js: DRILL scenarios for practice. Fixtures only: no network call and no live alert.
//
// Every record carries drill: true, the DRILL label, and a DRILL: prefix on its wording.
// readHazardFacts refuses drill facts unless the caller allows drill mode, and buildPlan
// refuses them unless drillMode is set, so drill data cannot reach a plan by accident.
// Drill alerts use locationMatch "region" and claim no feed, sender or authority.

/** The machine marker every drill output carries. The front end shows it. */
export const DRILL_LABEL = "DRILL";
export const DRILL_SCENARIOS = Object.freeze(["cyclone", "flood"]);

/**
 * @typedef {object} DrillScenario
 * @property {string} title
 * @property {string} event
 * @property {string} severity
 * @property {string} urgency
 * @property {string} certainty
 * @property {string} headline
 * @property {string} description
 * @property {string} instruction
 * @property {number} onsetHours
 * @property {number} durationHours
 * @property {string} situation  What a household would type. Classified like a real report.
 */

/** @type {Record<string, DrillScenario>} */
const SCENARIOS = {
  cyclone: {
    title: "Cyclone drill",
    event: "Tropical Cyclone Warning",
    severity: "Extreme",
    urgency: "Expected",
    certainty: "Likely",
    headline: "practice cyclone warning for this area.",
    description: "A practice cyclone scenario, for rehearsing a household plan. No cyclone is forecast.",
    instruction: "In a real warning, follow your official cyclone authority.",
    onsetHours: 2,
    durationHours: 12,
    situation: "Cyclone drill: strong winds and storm surge are coming and the power is out.",
  },
  flood: {
    title: "Flood drill",
    event: "Flash Flood Warning",
    severity: "Severe",
    urgency: "Immediate",
    certainty: "Likely",
    headline: "practice flood warning for this area.",
    description: "A practice flood scenario, for rehearsing a household plan. No flood is forecast.",
    instruction: "In a real warning, follow your official flood authority.",
    onsetHours: 0,
    durationHours: 6,
    situation: "Flood drill: water is rising in our street and we may have to leave.",
  },
};

/**
 * What a household would type for a drill scenario.
 * @param {string} scenario
 * @returns {string}
 */
export function drillSituation(scenario) {
  const s = SCENARIOS[scenario];
  if (!s) throw new Error(`unknown drill scenario: ${scenario}`);
  return s.situation;
}

/**
 * Hazard facts for a drill scenario, in the same shape the desk sends. Deterministic for
 * the same inputs and never touches the network.
 * @param {{scenario: string, cell: string, now: number}} input
 * @returns {any}
 */
export function drillFacts({ scenario, cell, now }) {
  const s = SCENARIOS[scenario];
  if (!s) throw new Error(`unknown drill scenario: ${scenario}`);
  const sent = new Date(Math.floor(now / 60_000) * 60_000).toISOString();
  const onset = new Date(Date.parse(sent) + s.onsetHours * 3_600_000).toISOString();
  const expires = new Date(Date.parse(sent) + s.durationHours * 3_600_000).toISOString();
  return {
    v: 1,
    cell,
    fetchedAt: sent,
    coverage: {
      status: "cap",
      note: "DRILL fixture: no live feed was read.",
      feeds: [{ id: "drill-fixture", authority: "DRILL fixture (not an official authority)" }],
    },
    alerts: [{
      id: `drill-${scenario}-1`,
      event: `DRILL: ${s.event}`,
      headline: `DRILL: ${s.headline}`,
      instruction: s.instruction,
      description: `DRILL. ${s.description}`,
      severity: s.severity,
      urgency: s.urgency,
      certainty: s.certainty,
      status: "active",
      locationMatch: "region",
      effective: sent,
      onset,
      expires,
      sent,
      senderName: "Lantern drill fixture (not an official authority)",
      feedUrl: null,
      sender: "lantern-drill",
      demo: false,
      drill: true,
      web: null,
      language: "en",
    }],
    flood: scenario === "flood"
      ? { status: "ok", level: "high", label: "DRILL fixture, not a river measurement", unit: "m³/s", peak: { date: "", discharge: 412, ratio: 3.2 }, notes: ["DRILL fixture."], gridPoint: null }
      : null,
    quakes: [],
    errors: [],
    drill: { label: DRILL_LABEL, scenario, title: s.title, note: "Practice data only. Not a real warning." },
  };
}
