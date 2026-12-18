// household.js: the household profile kept in the vault, and its validation.
//
// Only functional flags are stored, never diagnoses. Every object has a fixed set of
// keys; an unknown key is an error, and keys that look like medical details get a
// specific error telling the caller to store the functional need instead.

import { isLatLon, isGeohash } from "./geo.js";

export const AGE_BANDS = Object.freeze(["infant", "child", "teen", "adult", "older_adult"]);
export const MOBILITY_LEVELS = Object.freeze(["full", "limited", "wheelchair", "bedbound"]);
export const PET_KINDS = Object.freeze(["dog", "cat", "bird", "small_animal", "other"]);
export const CONTACT_CHANNELS = Object.freeze(["sms", "email"]);

const MOBILITY_RANK = { full: 0, limited: 1, wheelchair: 2, bedbound: 3 };
const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Z][A-Za-z]{1,3})?$/;
const DIAGNOSIS_LIKE = /diagnos|condition|disease|illness|medicat|prescri|allerg|disab|blood|hiv|cancer|diabet|pregnan|dementia|epilep|asthma|copd|mental|psych/i;

const KEYS = {
  household: ["version", "people", "pets", "vehicle", "location", "contacts", "checkin", "preferredLanguage"],
  person: ["id", "label", "ageBand", "mobility", "needsMainsPowerForMedicalDevice", "needsRefrigeratedMedication", "languages"],
  pet: ["kind", "count"],
  vehicle: ["available", "seats"],
  location: ["precise", "geohash", "label"],
  precise: ["lat", "lon"],
  contact: ["id", "name", "channel", "value"],
  checkin: ["contactIds"],
};

/**
 * @typedef {object} Person
 * @property {string} id
 * @property {string} [label]  Private nickname, such as "Grandma". Never disclosed.
 * @property {"infant"|"child"|"teen"|"adult"|"older_adult"} ageBand
 * @property {"full"|"limited"|"wheelchair"|"bedbound"} mobility
 * @property {boolean} needsMainsPowerForMedicalDevice
 * @property {boolean} [needsRefrigeratedMedication]
 * @property {string[]} languages
 *
 * @typedef {object} Household
 * @property {1} version
 * @property {Person[]} people
 * @property {{kind: string, count: number}[]} pets
 * @property {{available: boolean, seats?: number} | null} vehicle  null = not stated
 * @property {{precise?: {lat: number, lon: number}, geohash?: string, label?: string}} location
 * @property {{id: string, name: string, channel: "sms"|"email", value: string}[]} contacts
 * @property {{contactIds: string[]}} checkin
 * @property {string} preferredLanguage
 *
 * @typedef {{path: string, message: string}} ValidationError
 */

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string[]} allowed
 * @param {string} path
 * @param {ValidationError[]} errors
 */
function checkKeys(obj, allowed, path, errors) {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    errors.push({
      path: `${path}.${key}`,
      message: DIAGNOSIS_LIKE.test(key)
        ? "Medical details are never stored. Record only the functional need, such as needsMainsPowerForMedicalDevice or mobility."
        : "Unknown field.",
    });
  }
}

/**
 * @param {unknown} v
 * @param {number} max
 */
function shortText(v, max) {
  return typeof v === "string" && v.trim().length > 0 && v.length <= max;
}

/**
 * Validate a household profile and return a normalised copy.
 * @param {unknown} input
 * @returns {{ok: true, household: Household, errors: []} | {ok: false, errors: ValidationError[]}}
 */
export function validateHousehold(input) {
  /** @type {ValidationError[]} */
  const errors = [];
  if (!isObject(input)) return { ok: false, errors: [{ path: "$", message: "Household must be an object." }] };
  checkKeys(input, KEYS.household, "$", errors);
  if (input.version !== 1) errors.push({ path: "$.version", message: "Must be 1." });

  /** @type {Person[]} */
  const people = [];
  if (!Array.isArray(input.people) || input.people.length < 1 || input.people.length > 20) {
    errors.push({ path: "$.people", message: "List 1 to 20 people." });
  } else {
    const ids = new Set();
    input.people.forEach((p, i) => {
      const path = `$.people[${i}]`;
      if (!isObject(p)) { errors.push({ path, message: "Must be an object." }); return; }
      checkKeys(p, KEYS.person, path, errors);
      if (!shortText(p.id, 40) || ids.has(p.id)) errors.push({ path: `${path}.id`, message: "Needs a unique id of up to 40 characters." });
      ids.add(p.id);
      if (p.label !== undefined && !shortText(p.label, 60)) errors.push({ path: `${path}.label`, message: "Up to 60 characters." });
      if (!AGE_BANDS.includes(/** @type {string} */ (p.ageBand))) errors.push({ path: `${path}.ageBand`, message: `One of ${AGE_BANDS.join(", ")}.` });
      if (!MOBILITY_LEVELS.includes(/** @type {string} */ (p.mobility))) errors.push({ path: `${path}.mobility`, message: `One of ${MOBILITY_LEVELS.join(", ")}.` });
      if (typeof p.needsMainsPowerForMedicalDevice !== "boolean") errors.push({ path: `${path}.needsMainsPowerForMedicalDevice`, message: "true or false." });
      if (p.needsRefrigeratedMedication !== undefined && typeof p.needsRefrigeratedMedication !== "boolean") errors.push({ path: `${path}.needsRefrigeratedMedication`, message: "true or false." });
      const langs = Array.isArray(p.languages) ? p.languages : [];
      if (!Array.isArray(p.languages) || langs.length < 1 || langs.length > 5 || !langs.every((l) => typeof l === "string" && LANGUAGE_RE.test(l))) {
        errors.push({ path: `${path}.languages`, message: "1 to 5 language codes such as en, ta or pt-BR." });
      }
      people.push(/** @type {Person} */ ({
        id: p.id,
        ...(p.label !== undefined ? { label: p.label } : {}),
        ageBand: p.ageBand,
        mobility: p.mobility,
        needsMainsPowerForMedicalDevice: p.needsMainsPowerForMedicalDevice,
        needsRefrigeratedMedication: p.needsRefrigeratedMedication === true,
        languages: [...new Set(langs)],
      }));
    });
  }

  const pets = [];
  if (input.pets !== undefined) {
    if (!Array.isArray(input.pets) || input.pets.length > 10) errors.push({ path: "$.pets", message: "Up to 10 entries." });
    else input.pets.forEach((p, i) => {
      const path = `$.pets[${i}]`;
      if (!isObject(p)) { errors.push({ path, message: "Must be an object." }); return; }
      checkKeys(p, KEYS.pet, path, errors);
      if (!PET_KINDS.includes(/** @type {string} */ (p.kind))) errors.push({ path: `${path}.kind`, message: `One of ${PET_KINDS.join(", ")}.` });
      if (!Number.isInteger(p.count) || /** @type {number} */ (p.count) < 1 || /** @type {number} */ (p.count) > 20) errors.push({ path: `${path}.count`, message: "Whole number 1 to 20." });
      pets.push({ kind: /** @type {string} */ (p.kind), count: /** @type {number} */ (p.count) });
    });
  }

  /** @type {Household["vehicle"]} */
  let vehicle = null;
  if (input.vehicle !== undefined && input.vehicle !== null) {
    if (!isObject(input.vehicle)) errors.push({ path: "$.vehicle", message: "Must be an object." });
    else {
      checkKeys(input.vehicle, KEYS.vehicle, "$.vehicle", errors);
      if (typeof input.vehicle.available !== "boolean") errors.push({ path: "$.vehicle.available", message: "true or false." });
      const seats = input.vehicle.seats;
      if (seats !== undefined && (!Number.isInteger(seats) || /** @type {number} */ (seats) < 1 || /** @type {number} */ (seats) > 12)) errors.push({ path: "$.vehicle.seats", message: "Whole number 1 to 12." });
      vehicle = { available: input.vehicle.available === true, ...(seats !== undefined ? { seats: /** @type {number} */ (seats) } : {}) };
    }
  }

  /** @type {Household["location"]} */
  const location = {};
  if (input.location !== undefined) {
    if (!isObject(input.location)) errors.push({ path: "$.location", message: "Must be an object." });
    else {
      const loc = input.location;
      checkKeys(loc, KEYS.location, "$.location", errors);
      if (loc.precise !== undefined) {
        if (isObject(loc.precise)) checkKeys(loc.precise, KEYS.precise, "$.location.precise", errors);
        if (!isLatLon(loc.precise)) errors.push({ path: "$.location.precise", message: "Needs lat (-90..90) and lon (-180..180)." });
        else location.precise = { lat: loc.precise.lat, lon: loc.precise.lon };
      }
      if (loc.geohash !== undefined) {
        if (!isGeohash(loc.geohash) || loc.geohash.length < 3) errors.push({ path: "$.location.geohash", message: "A geohash of 3 to 12 characters." });
        else location.geohash = loc.geohash;
      }
      if (loc.label !== undefined) {
        if (!shortText(loc.label, 200)) errors.push({ path: "$.location.label", message: "Up to 200 characters." });
        else location.label = /** @type {string} */ (loc.label);
      }
    }
  }

  const contacts = [];
  const contactIds = new Set();
  if (input.contacts !== undefined) {
    if (!Array.isArray(input.contacts) || input.contacts.length > 10) errors.push({ path: "$.contacts", message: "Up to 10 contacts." });
    else input.contacts.forEach((c, i) => {
      const path = `$.contacts[${i}]`;
      if (!isObject(c)) { errors.push({ path, message: "Must be an object." }); return; }
      checkKeys(c, KEYS.contact, path, errors);
      if (!shortText(c.id, 40) || contactIds.has(c.id)) errors.push({ path: `${path}.id`, message: "Needs a unique id." });
      contactIds.add(c.id);
      if (!shortText(c.name, 80)) errors.push({ path: `${path}.name`, message: "Up to 80 characters." });
      if (!CONTACT_CHANNELS.includes(/** @type {string} */ (c.channel))) errors.push({ path: `${path}.channel`, message: "sms or email." });
      if (!shortText(c.value, 254)) errors.push({ path: `${path}.value`, message: "A phone number or email address." });
      contacts.push(/** @type {Household["contacts"][number]} */ ({ id: c.id, name: c.name, channel: c.channel, value: c.value }));
    });
  }

  /** @type {string[]} */
  let checkinIds = [];
  if (input.checkin !== undefined) {
    if (!isObject(input.checkin)) errors.push({ path: "$.checkin", message: "Must be an object." });
    else {
      checkKeys(input.checkin, KEYS.checkin, "$.checkin", errors);
      const ids = input.checkin.contactIds;
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && contactIds.has(id))) {
        errors.push({ path: "$.checkin.contactIds", message: "Each id must match a contact." });
      } else checkinIds = [...new Set(/** @type {string[]} */ (ids))];
    }
  }

  const preferredLanguage = input.preferredLanguage ?? "en";
  if (typeof preferredLanguage !== "string" || !LANGUAGE_RE.test(preferredLanguage)) errors.push({ path: "$.preferredLanguage", message: "A language code such as en." });

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    household: {
      version: 1, people, pets, vehicle, location, contacts,
      checkin: { contactIds: checkinIds },
      preferredLanguage: /** @type {string} */ (preferredLanguage),
    },
  };
}

/**
 * @typedef {object} FunctionalSummary
 * @property {number} people
 * @property {Record<string, number>} ageBands
 * @property {Record<string, number>} mobility
 * @property {"full"|"limited"|"wheelchair"|"bedbound"} worstMobility
 * @property {number} powerDependent
 * @property {number} refrigeratedMedication
 * @property {Record<string, number>} pets
 * @property {number} petCount
 * @property {boolean | null} vehicle  null = not stated
 * @property {number | null} seats
 * @property {string[]} languages
 * @property {string} preferredLanguage
 */

/**
 * Counts and flags derived from a validated household. Contains no names, labels,
 * contacts or location.
 * @param {Household} household
 * @returns {FunctionalSummary}
 */
export function functionalSummary(household) {
  /** @type {Record<string, number>} */
  const ageBands = Object.fromEntries(AGE_BANDS.map((b) => [b, 0]));
  /** @type {Record<string, number>} */
  const mobility = Object.fromEntries(MOBILITY_LEVELS.map((m) => [m, 0]));
  /** @type {FunctionalSummary["worstMobility"]} */
  let worst = "full";
  let powerDependent = 0;
  let refrigerated = 0;
  const languages = new Set();
  for (const p of household.people) {
    ageBands[p.ageBand]++;
    mobility[p.mobility]++;
    if (MOBILITY_RANK[p.mobility] > MOBILITY_RANK[worst]) worst = p.mobility;
    if (p.needsMainsPowerForMedicalDevice) powerDependent++;
    if (p.needsRefrigeratedMedication) refrigerated++;
    for (const l of p.languages) languages.add(l.split("-")[0]);
  }
  /** @type {Record<string, number>} */
  const pets = {};
  let petCount = 0;
  for (const p of household.pets) { pets[p.kind] = (pets[p.kind] || 0) + p.count; petCount += p.count; }
  return {
    people: household.people.length,
    ageBands,
    mobility,
    worstMobility: worst,
    powerDependent,
    refrigeratedMedication: refrigerated,
    pets,
    petCount,
    vehicle: household.vehicle ? household.vehicle.available : null,
    seats: household.vehicle?.seats ?? null,
    languages: [...languages].sort(),
    preferredLanguage: household.preferredLanguage,
  };
}
