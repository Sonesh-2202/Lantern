// disclosure.js: the minimal-disclosure planner. The privacy heart of Lantern.
//
// planDisclosure(household, intent, destination, options) decides which facts may
// leave the vault for one destination and one capability, at what precision, and
// writes the exact sentence that will be sent. It is deterministic. The model can pick
// a capability and a few options from fixed lists, but it can never add a field, raise
// a precision or write the sentence. The consent gate (consent.js) refuses any outgoing
// request that is not byte-identical to a sentence produced here.

import { validateHousehold, functionalSummary } from "./household.js";
import { geohashEncode, roundCoord } from "./geo.js";
import { safeId } from "./sanitize.js";

export const DESTINATION_TYPES = Object.freeze(["hazard", "shelter", "care", "sensor", "resilience"]);

export const CARE_KINDS = Object.freeze(["hospital", "clinic", "pharmacy", "oxygen_supplier", "power_backup", "cooling_centre"]);
const CARE_LABELS = {
  hospital: "hospital", clinic: "clinic", pharmacy: "pharmacy", oxygen_supplier: "oxygen supplier",
  power_backup: "power backup", cooling_centre: "cooling centre",
};

export const REPORT_TYPES = Object.freeze([
  "road_blocked", "shelter_full", "shelter_closed", "flooding_seen", "fire_seen", "structural_damage", "power_out", "hazard_other",
]);
const REPORT_LABELS = {
  road_blocked: "blocked road", shelter_full: "shelter full", shelter_closed: "shelter closed", flooding_seen: "flooding seen",
  fire_seen: "fire seen", structural_damage: "structural damage", power_out: "power out", hazard_other: "other hazard",
};

/**
 * The policy table. For each capability: the destination type that offers it, the
 * intent options the caller may set, and the vault facts that may leave.
 * Precision: area cells are geohash-5 (about 5 km); field reports use geohash-6 (about
 * 1 km); exact coordinates only with a user grant for that one destination origin.
 */
export const POLICY = Object.freeze({
  hazard_check: { destination: "hazard", options: [], shares: ["area_cell"] },
  sensor_read: { destination: "sensor", options: [], shares: ["area_cell"] },
  shelter_match: {
    destination: "shelter", options: [],
    shares: ["area_cell", "party_size", "access_need", "medical_power", "refrigerated_medication", "pets", "languages", "vehicle"],
  },
  shelter_hold: {
    destination: "shelter", options: ["shelterId"],
    shares: ["shelter_id", "party_size", "access_need", "medical_power", "refrigerated_medication", "pets"],
  },
  field_report: { destination: "shelter", options: ["reportType", "subjectId"], shares: ["report_type", "subject_id", "report_cell"] },
  care_find: { destination: "care", options: ["careKinds"], shares: ["care_kinds", "area_cell", "medical_power"], preciseGrantable: true },
  resilience_info: { destination: "resilience", options: [], shares: [] },
});

export const CAPABILITIES = Object.freeze(Object.keys(POLICY));

export const AREA_PRECISION = 5;
export const REPORT_PRECISION = 6;
export const PRECISE_DECIMALS = 4;

/**
 * Every word a sentence can contain besides the rendered field values. The property
 * tests check that a sentence minus its field texts uses only these words.
 */
export const TEMPLATE_LEXICON = Object.freeze(new Set((
  "active official alerts flood outlook and recent earthquakes for geohash area latest water level rate of rise near "
  + "find open shelters needs languages request a place hold at shelter field report in location "
  + "muster points evacuation steps contacts this organisation"
).split(" ")));

/**
 * @typedef {{type: string, origin: string}} Destination
 * @typedef {{capability: string, careKinds?: string[], shelterId?: string, reportType?: string, subjectId?: string}} Intent
 * @typedef {{origin: string, field: "precise_location"}} Grant  Made by the user in the vault UI, never by the model.
 * @typedef {{name: string, value: unknown, text: string, precision?: string}} DisclosedField
 * @typedef {{field: string, reason: string}} Redaction
 * @typedef {object} DisclosurePlan
 * @property {true} ok
 * @property {Destination} destination
 * @property {string} capability
 * @property {DisclosedField[]} fields
 * @property {string} sentence
 * @property {Redaction[]} redactions
 */

/**
 * @param {string} reason
 * @returns {{ok: false, reason: string}}
 */
const refuse = (reason) => ({ ok: false, reason });

/**
 * @param {unknown} origin
 * @returns {string | null} the normalised origin
 */
function normaliseOrigin(origin) {
  if (typeof origin !== "string") return null;
  let url;
  try { url = new URL(origin); } catch { return null; }
  if (url.origin === "null" || url.username || url.password) return null;
  const loopback = url.hostname === "localhost" || url.hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return null;
  return url.origin;
}

/**
 * @param {number} n
 * @param {string} one
 * @param {string} many
 */
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * List words as "a", "a and b", "a, b and c".
 * @param {string[]} items
 */
function joinAnd(items) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const PET_WORDS = {
  dog: ["dog", "dogs"], cat: ["cat", "cats"], bird: ["bird", "birds"],
  small_animal: ["small animal", "small animals"], other: ["other pet", "other pets"],
};

/**
 * Plan one disclosure.
 * @param {unknown} householdInput  The vault profile.
 * @param {unknown} intentInput     What the caller (possibly the model) asks for.
 * @param {unknown} destinationInput  {type, origin} of the desk.
 * @param {{grants?: Grant[]}} [options]
 * @returns {DisclosurePlan | {ok: false, reason: string}}
 */
export function planDisclosure(householdInput, intentInput, destinationInput, options = {}) {
  const valid = validateHousehold(householdInput);
  if (!valid.ok) return refuse(`The household profile is not valid: ${valid.errors[0].path} ${valid.errors[0].message}`);
  const household = valid.household;
  const summary = functionalSummary(household);

  if (!destinationInput || typeof destinationInput !== "object") return refuse("A destination {type, origin} is required.");
  const dest = /** @type {Record<string, unknown>} */ (destinationInput);
  if (!DESTINATION_TYPES.includes(/** @type {string} */ (dest.type))) return refuse(`Unknown destination type. Use one of ${DESTINATION_TYPES.join(", ")}.`);
  const origin = normaliseOrigin(dest.origin);
  if (!origin) return refuse("The destination origin must be an https origin (or http on a loopback host).");
  const destination = { type: /** @type {string} */ (dest.type), origin };

  if (!intentInput || typeof intentInput !== "object" || Array.isArray(intentInput)) return refuse("An intent {capability, ...} is required.");
  const intent = /** @type {Record<string, unknown>} */ (intentInput);
  const capability = /** @type {string} */ (intent.capability);
  const policy = /** @type {Record<string, any>} */ (POLICY)[capability];
  if (!policy || !Object.hasOwn(POLICY, capability)) return refuse(`Unknown capability. Use one of ${CAPABILITIES.join(", ")}.`);
  if (policy.destination !== destination.type) return refuse(`A ${destination.type} desk does not offer ${capability}.`);
  for (const key of Object.keys(intent)) {
    if (key === "capability") continue;
    if (!policy.options.includes(key)) return refuse(`The intent field "${key}" is not allowed for ${capability}. Disclosures cannot be widened.`);
  }

  // Location: the area cell is always coarse. Exact coordinates need a user grant for
  // this exact origin, and only for capabilities that allow it.
  const precise = household.location.precise;
  const cellFrom = (/** @type {number} */ len) => precise
    ? geohashEncode(precise.lat, precise.lon, len)
    : household.location.geohash ? household.location.geohash.slice(0, len) : null;
  const grants = Array.isArray(options.grants) ? options.grants : [];
  const preciseGranted = !!policy.preciseGrantable && !!precise
    && grants.some((g) => g && g.field === "precise_location" && normaliseOrigin(g.origin) === origin);

  /** @type {DisclosedField[]} */
  const fields = [];
  /** @type {Record<string, DisclosedField>} */
  const byName = {};
  /** @param {DisclosedField} f */
  const add = (f) => { fields.push(f); byName[f.name] = f; };

  const accessNeed = summary.mobility.wheelchair + summary.mobility.bedbound > 0 ? "wheelchair access"
    : summary.mobility.limited > 0 ? "step-free access" : null;
  const petTexts = Object.keys(PET_WORDS).filter((k) => summary.pets[k] > 0)
    .map((k) => `${summary.pets[k]} ${summary.pets[k] === 1 ? PET_WORDS[/** @type {keyof PET_WORDS} */ (k)][0] : PET_WORDS[/** @type {keyof PET_WORDS} */ (k)][1]}`);

  for (const name of policy.shares) {
    switch (name) {
      case "area_cell": {
        if (preciseGranted && precise) {
          const lat = roundCoord(precise.lat, PRECISE_DECIMALS);
          const lon = roundCoord(precise.lon, PRECISE_DECIMALS);
          add({ name: "precise_location", value: { lat, lon }, text: `${lat.toFixed(PRECISE_DECIMALS)}, ${lon.toFixed(PRECISE_DECIMALS)}`, precision: `coordinates to ${PRECISE_DECIMALS} decimals (about 11 m), granted by the user for ${origin}` });
          break;
        }
        const cell = cellFrom(AREA_PRECISION);
        if (!cell) return refuse("The vault has no location. Add one first.");
        add({ name: "area_cell", value: cell, text: cell, precision: `geohash-${cell.length} cell (about ${cell.length >= 5 ? "5" : "20 or more"} km)` });
        break;
      }
      case "report_cell": {
        const cell = cellFrom(REPORT_PRECISION);
        if (!cell) return refuse("The vault has no location. Add one first.");
        add({ name: "report_cell", value: cell, text: cell, precision: `geohash-${cell.length} cell (about ${cell.length >= 6 ? "1" : "5 or more"} km)` });
        break;
      }
      case "party_size":
        add({ name: "party_size", value: summary.people, text: count(summary.people, "person", "people") });
        break;
      case "access_need":
        if (accessNeed) add({ name: "access_need", value: accessNeed, text: accessNeed });
        break;
      case "medical_power":
        if (summary.powerDependent > 0) add({ name: "medical_power", value: true, text: "power for a medical device" });
        break;
      case "refrigerated_medication":
        if (summary.refrigeratedMedication > 0) add({ name: "refrigerated_medication", value: true, text: "a fridge for medicine" });
        break;
      case "pets":
        if (petTexts.length) add({ name: "pets", value: { ...summary.pets }, text: petTexts.join(", ") });
        break;
      case "languages":
        if (summary.languages.length) add({ name: "languages", value: summary.languages, text: summary.languages.join(", ") });
        break;
      case "vehicle":
        if (summary.vehicle !== null) add({ name: "vehicle", value: summary.vehicle, text: summary.vehicle ? "has a vehicle" : "no vehicle" });
        break;
      case "care_kinds": {
        let kinds;
        if (intent.careKinds !== undefined) {
          const asked = intent.careKinds;
          if (!Array.isArray(asked) || asked.length < 1 || asked.length > 4 || !asked.every((k) => CARE_KINDS.includes(k))) {
            return refuse(`careKinds must list 1 to 4 of ${CARE_KINDS.join(", ")}.`);
          }
          kinds = CARE_KINDS.filter((k) => asked.includes(k));
        } else {
          kinds = CARE_KINDS.filter((k) => k === "hospital" || k === "pharmacy" || (k === "power_backup" && summary.powerDependent > 0));
        }
        add({ name: "care_kinds", value: kinds, text: joinAnd(kinds.map((k) => /** @type {Record<string, string>} */ (CARE_LABELS)[k])) });
        break;
      }
      case "shelter_id": {
        const id = safeId(intent.shelterId);
        if (!id) return refuse("shelterId must be a shelter id from the desk's results (letters, digits, . _ : -).");
        add({ name: "shelter_id", value: id, text: id });
        break;
      }
      case "report_type": {
        if (!REPORT_TYPES.includes(/** @type {string} */ (intent.reportType))) return refuse(`reportType must be one of ${REPORT_TYPES.join(", ")}.`);
        const type = /** @type {keyof REPORT_LABELS} */ (intent.reportType);
        add({ name: "report_type", value: type, text: REPORT_LABELS[type] });
        break;
      }
      case "subject_id": {
        if (intent.subjectId === undefined) break;
        const id = safeId(intent.subjectId);
        if (!id) return refuse("subjectId must be a shelter id from the desk's results.");
        add({ name: "subject_id", value: id, text: id });
        break;
      }
      default:
        return refuse(`Internal policy error: unknown field ${name}.`);
    }
  }

  const sentence = writeSentence(capability, byName);
  return { ok: true, destination, capability, fields, sentence, redactions: redactionsFor(household, summary, fields, preciseGranted) };
}

/**
 * Write the outgoing sentence from the disclosed fields only.
 * @param {string} capability
 * @param {Record<string, DisclosedField>} f
 */
function writeSentence(capability, f) {
  const needs = ["access_need", "medical_power", "refrigerated_medication", "pets"].filter((n) => f[n]).map((n) => f[n].text);
  const needsPart = needs.length ? `; needs: ${needs.join(", ")}` : "";
  const where = f.precise_location ? `location ${f.precise_location.text}` : `geohash area ${f.area_cell?.text}`;
  switch (capability) {
    case "hazard_check":
      return `Active official alerts, flood outlook and recent earthquakes for ${where}.`;
    case "sensor_read":
      return `Latest water level and rate of rise near ${where}.`;
    case "shelter_match":
      return `Find open shelters near ${where} for ${f.party_size.text}${needsPart}`
        + `${f.languages ? `; languages ${f.languages.text}` : ""}${f.vehicle ? `; ${f.vehicle.text}` : ""}.`;
    case "shelter_hold":
      return `Request a place hold at shelter ${f.shelter_id.text} for ${f.party_size.text}${needsPart}.`;
    case "field_report":
      return `Field report: ${f.report_type.text}${f.subject_id ? ` at shelter ${f.subject_id.text}` : ""} in geohash area ${f.report_cell.text}.`;
    case "care_find": {
      const power = f.medical_power ? `; needs: ${f.medical_power.text}` : "";
      return `Find ${f.care_kinds.text} near ${where}${power}.`;
    }
    case "resilience_info":
      return "Muster points, evacuation steps and contacts for this organisation.";
    default:
      throw new Error(`no sentence template for ${capability}`);
  }
}

/**
 * What the vault holds that this disclosure leaves out, and why.
 * @param {import("./household.js").Household} household
 * @param {import("./household.js").FunctionalSummary} summary
 * @param {DisclosedField[]} fields
 * @param {boolean} preciseGranted
 * @returns {Redaction[]}
 */
function redactionsFor(household, summary, fields, preciseGranted) {
  const shared = new Set(fields.map((f) => f.name));
  /** @type {Redaction[]} */
  const out = [];
  if (household.people.some((p) => p.label)) out.push({ field: "person_labels", reason: "never shared" });
  if (household.contacts.length) out.push({ field: "contacts", reason: "never shared" });
  if (household.location.label) out.push({ field: "address_label", reason: "never shared" });
  if (household.location.precise && !preciseGranted) {
    out.push({
      field: "precise_location",
      reason: shared.has("area_cell") ? "coarsened to a geohash-5 cell (about 5 km)"
        : shared.has("report_cell") ? "coarsened to a geohash-6 cell (about 1 km)" : "not needed for this request",
    });
  }
  out.push({ field: "age_bands", reason: "not needed for this request" });
  if (summary.worstMobility !== "full") {
    out.push({ field: "mobility", reason: shared.has("access_need") ? "shared only as an access need, without who or how many" : "not needed for this request" });
  }
  if (summary.powerDependent && !shared.has("medical_power")) out.push({ field: "medical_power", reason: "not needed for this request" });
  if (summary.powerDependent && shared.has("medical_power")) out.push({ field: "medical_power_count", reason: "shared only as a need, without who or how many" });
  if (summary.refrigeratedMedication && !shared.has("refrigerated_medication")) out.push({ field: "refrigerated_medication", reason: "not needed for this request" });
  if (summary.petCount && !shared.has("pets")) out.push({ field: "pets", reason: "not needed for this request" });
  if (summary.vehicle !== null && !shared.has("vehicle")) out.push({ field: "vehicle", reason: "not needed for this request" });
  if (!shared.has("languages")) out.push({ field: "languages", reason: "not needed for this request" });
  if (!shared.has("party_size")) out.push({ field: "party_size", reason: "not needed for this request" });
  return out;
}
