// Shared test helpers: fixtures, sample households and a seeded random generator.
import { readFileSync } from "node:fs";

const FIXTURES = new URL("./fixtures/", import.meta.url);

/** @param {string} name */
export const fixture = (name) => readFileSync(new URL(name, FIXTURES), "utf8");
/** @param {string} name */
export const fixtureJson = (name) => JSON.parse(fixture(name));
export const regionsConfig = () => JSON.parse(readFileSync(new URL("../../../config/regions.json", import.meta.url), "utf8"));

export const HOUSTON = { lat: 29.7604, lon: -95.3698 };
export const CHENNAI = { lat: 13.0827, lon: 80.2707 };
export const COLOGNE = { lat: 50.9375, lon: 6.9603 };

/** A household with every kind of private detail, each carrying a canary string. */
export function richHousehold(overrides = {}) {
  return {
    version: 1,
    people: [
      { id: "p1", label: "CANARY_LABEL_Grandma", ageBand: "older_adult", mobility: "wheelchair", needsMainsPowerForMedicalDevice: true, needsRefrigeratedMedication: true, languages: ["ta", "en"] },
      { id: "p2", label: "CANARY_LABEL_Priya", ageBand: "adult", mobility: "full", needsMainsPowerForMedicalDevice: false, languages: ["ta", "en"] },
      { id: "p3", ageBand: "infant", mobility: "full", needsMainsPowerForMedicalDevice: false, languages: ["ta"] },
    ],
    pets: [{ kind: "dog", count: 1 }],
    vehicle: { available: false },
    location: { precise: { lat: 13.08271, lon: 80.27073 }, label: "CANARY_ADDRESS 12 Example Street" },
    contacts: [
      { id: "c1", name: "CANARY_CONTACT_Ravi", channel: "sms", value: "+91 98400 12345" },
      { id: "c2", name: "CANARY_CONTACT_Mei", channel: "email", value: "mei@example.org" },
    ],
    checkin: { contactIds: ["c1", "c2"] },
    preferredLanguage: "en",
    ...overrides,
  };
}

/** A small household with no special needs. */
export function simpleHousehold(overrides = {}) {
  return {
    version: 1,
    people: [{ id: "a", ageBand: "adult", mobility: "full", needsMainsPowerForMedicalDevice: false, languages: ["en"] }],
    location: { precise: { ...HOUSTON } },
    vehicle: { available: true, seats: 4 },
    preferredLanguage: "en",
    ...overrides,
  };
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DESKS = {
  hazard: { type: "hazard", origin: "https://hazard.lantern.example", label: "Lantern Hazard Desk" },
  shelter: { type: "shelter", origin: "https://shelter.lantern.example", label: "Ward 12 Shelter Desk" },
  care: { type: "care", origin: "https://care.lantern.example", label: "Care Desk (DEMO DATA)" },
  sensor: { type: "sensor", origin: "https://sensor.lantern.example", label: "River Sensor" },
};
