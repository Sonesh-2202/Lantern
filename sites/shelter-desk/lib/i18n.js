// i18n.js: the fixed text of the deterministic plan, in the five plan languages.
//
// Every fixed string lives in strings/<lang>.js under the same key, with the same
// {placeholders}. English is the reference. A key missing in a language falls back to
// English, but the test suite fails on any missing key, so the fallback is a safety net only.
//
// Values may match English only for the keys listed in INTENTIONALLY_SAME, each with the
// reason. The DEMO DATA and DRILL DATA labels are kept in English so that the markers in the
// data, in verify.js and in the validators match the text a person reads.
//
// Facts (names, numbers, clock times) are never translated: they come from the data.

import en from "./strings/en.js";
import de from "./strings/de.js";
import es from "./strings/es.js";
import ta from "./strings/ta.js";
import hi from "./strings/hi.js";

export const PLAN_LANGUAGES = Object.freeze(["en", "de", "es", "ta", "hi"]);

/** @type {Record<string, Record<string, string>>} */
const TABLES = { en, de, es, ta, hi };

/** Locale used for month names and day numbers. Clock times are always 24-hour digits. */
export const LOCALE = Object.freeze({ en: "en-GB", de: "de-DE", es: "es-ES", ta: "ta-IN", hi: "hi-IN" });

/**
 * Keys whose value may equal the English value in any language, with the reason.
 * Anything else that matches English fails the test.
 * @type {ReadonlyMap<string, string>}
 */
export const INTENTIONALLY_SAME = new Map([
  ["src.badge.demo", "DEMO DATA label, kept in English"],
  ["src.badge.drill", "DRILL DATA label, kept in English"],
  ["step.prefix.demo", "DEMO DATA label, kept in English"],
  ["step.prefix.drill", "DRILL DATA label, kept in English"],
  ["src.line.plain", "placeholders only"],
  ["src.line.badged", "placeholders only in some languages"],
  ["alt.itemNoKm", "placeholder only"],
  ["kind.hospital", "the same word in Spanish"],
  ["age.min", "the same abbreviation in Spanish"],
  ["age.h", "the same abbreviation in Spanish"],
  ["pack.no", "the same word in Spanish"],
]);

/**
 * Plan language for a language tag: "de-AT" gives "de"; anything not in the plan
 * languages gives "en".
 * @param {unknown} tag
 * @returns {string}
 */
export function planLanguage(tag) {
  const base = typeof tag === "string" ? tag.split("-")[0].toLowerCase() : "";
  return PLAN_LANGUAGES.includes(base) ? base : "en";
}

/**
 * One fixed string, with its {placeholders} filled in. Missing placeholders become "".
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @returns {string}
 */
export function tr(lang, key, params = {}) {
  const table = TABLES[lang] || en;
  const raw = table[key] ?? en[key];
  if (raw === undefined) throw new Error(`unknown plan string: ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_, name) => (params[name] === undefined || params[name] === null ? "" : String(params[name])));
}

/**
 * A fixed string whose parameters may be computed from data:
 *   ageHours: a number of hours, or null. Becomes {age}, in words for the language.
 *   modeKey: a key under speed.*. Becomes {mode}.
 *   sender: a name, or null for "an unknown sender".
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @returns {string}
 */
export function expand(lang, key, params = {}) {
  const p = { ...params };
  if ("ageHours" in p) { p.age = ageText(lang, /** @type {number | null} */ (p.ageHours)); delete p.ageHours; }
  if ("modeKey" in p) { p.mode = tr(lang, String(p.modeKey)); delete p.modeKey; }
  if (key === "reason.unverifiedAlert" && (p.sender === null || p.sender === undefined || p.sender === "")) p.sender = tr(lang, "sender.unknown");
  return tr(lang, key, p);
}

/**
 * An age in words, in the language: "9 min", "2 h", "3 days".
 * @param {string} lang
 * @param {number | null | undefined} hours
 * @returns {string}
 */
export function ageText(lang, hours) {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return tr(lang, "age.unknown");
  if (hours < 1) return tr(lang, "age.min", { n: Math.max(1, Math.round(hours * 60)) });
  if (hours < 48) return tr(lang, "age.h", { n: Math.round(hours) });
  return tr(lang, "age.days", { n: Math.round(hours / 24) });
}

/** The reference key list. Every other language must match it exactly. */
export const STRING_KEYS = Object.freeze(Object.keys(en));

/** For the tests and for the review list. */
export const TABLE_FOR = (/** @type {string} */ lang) => TABLES[lang];
