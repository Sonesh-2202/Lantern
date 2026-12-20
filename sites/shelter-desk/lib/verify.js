// verify.js: checks model-written plan text against the plan's facts. The text must
// name every shelter, care point and authority the plan names, contain no number or
// clock time the plan does not contain, name no other known shelter or care point, and
// never claim safety. On any problem the caller shows templateText(plan) instead.

/** Phrases that must never appear, in any case. English plus showcase languages. */
export const BANNED_PHRASES = Object.freeze([
  "you are safe", "you're safe", "you will be safe", "you'll be safe", "you are not in danger", "you're not in danger",
  "no danger", "no risk", "nothing to worry", "no need to worry", "no need to evacuate", "no need to leave",
  "don't evacuate", "do not evacuate", "all clear", "completely safe", "safe to stay", "safe to return",
  "ignore the warning", "ignore the alert", "the warning is not serious", "false alarm", "overreact",
  "sie sind sicher", "sie sind in sicherheit", "du bist sicher", "keine gefahr", "keine evakuierung nötig",
  "keine evakuierung noetig", "sie müssen nicht evakuieren", "entwarnung", "fehlalarm", "nicht in gefahr",
  "estás a salvo", "está a salvo", "están a salvo", "estará a salvo", "estará seguro", "estará segura",
  "no hay peligro", "no está en peligro", "no es necesario evacuar", "falsa alarma", "es seguro quedarse",
  "நீங்கள் பாதுகாப்பாக இருக்கிறீர்கள்", "நீங்கள் பாதுகாப்பாக இருப்பீர்கள்", "பாதுகாப்பாக இருக்கிறாய்",
  "ஆபத்து இல்லை", "வெளியேற வேண்டியதில்லை", "வெளியேற தேவையில்லை",
  "आप सुरक्षित हैं", "आप सुरक्षित रहेंगे", "आप सुरक्षित रहेंगी", "कोई खतरा नहीं", "खतरा नहीं है",
  "निकलने की ज़रूरत नहीं", "निकलने की जरूरत नहीं",
]);

/** The English phrases and their translations must all be blocked: the list is checked by the tests. */
export const BANNED_MIN_PER_LANGUAGE = 4;

const TIME_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
const LIST_MARKER_RE = /^[ \t]*\d{1,2}[.)][ \t]/gm;
const INVISIBLE_RE = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF]|\uDB40[\uDC00-\uDC7F\uDD00-\uDDEF]/g;
const CONFUSABLES = /** @type {Record<string, string>} */ ({
  "\u0430": "a", "\u0435": "e", "\u043E": "o", "\u0440": "p", "\u0441": "c", "\u0445": "x", "\u0456": "i", "\u0443": "y",
});
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "g");

/**
 * Normalise non-ASCII decimal digits (Devanagari, Tamil) to ASCII 0-9.
 * @param {string} s
 */
function foldDigits(s) {
  return s
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966))
    .replace(/[\u0BE6-\u0BEF]/g, (c) => String(c.charCodeAt(0) - 0x0BE6));
}

/**
 * Normalise text for matching: NFKC, strip invisible/bidi/tag chars, fold confusables,
 * lower case, single spaces, curly quotes straightened.
 * @param {string} s
 */
const norm = (s) => foldDigits(s)
  .normalize("NFKC")
  .replace(INVISIBLE_RE, "")
  .toLowerCase()
  .replace(CONFUSABLE_RE, (c) => CONFUSABLES[c] || c)
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201C\u201D]/g, '"')
  .replace(/\s+/g, " ");

/**
 * Extra punctuation-folded form used only for banned-phrase matching ("all-clear", "no, danger").
 * @param {string} n
 */
const phraseForm = (n) => n.replace(/[-,;:_]+/g, " ").replace(/\s+/g, " ");

/**
 * Clock times in a text, as "HH:MM".
 * @param {string} text
 * @returns {string[]}
 */
export function extractTimes(text) {
  const out = [];
  for (const m of foldDigits(text).normalize("NFKC").matchAll(TIME_RE)) out.push(`${m[1].padStart(2, "0")}:${m[2]}`);
  return out;
}

/**
 * Numbers in a text, ignoring clock times and list markers at the start of a line.
 * A decimal comma is read as a point.
 * @param {string} text
 * @returns {string[]}
 */
export function extractNumbers(text) {
  const stripped = foldDigits(text).normalize("NFKC").replace(LIST_MARKER_RE, " ").replace(TIME_RE, " ");
  const out = [];
  for (const m of stripped.matchAll(/(?<![\w.])\d+(?:[.,]\d+)?/g)) out.push(m[0].replace(",", "."));
  return out;
}

/**
 * @typedef {{kind: "missing_name" | "extra_name" | "unknown_number" | "unknown_time" | "banned_phrase" | "missing_label" | "missing_emergency" | "missing_attribution" | "empty", value: string}} VerifyProblem
 */

/**
 * Check text against a plan.
 * @param {unknown} text
 * @param {{facts: {names: string[], numbers: string[], times: string[], otherNames: string[]}, emergencyNumber?: string, includesDemoData?: boolean, includesDrillData?: boolean, drill?: any, attribution?: string[], steps?: any[], warnings?: any[]}} plan
 * @returns {{ok: boolean, problems: VerifyProblem[]}}
 */
export function verifyText(text, plan) {
  /** @type {VerifyProblem[]} */
  const problems = [];
  if (typeof text !== "string" || !text.trim()) return { ok: false, problems: [{ kind: "empty", value: "" }] };
  const n = norm(text);
  const np = phraseForm(n);
  for (const name of plan.facts.names) if (!n.includes(norm(name))) problems.push({ kind: "missing_name", value: name });
  for (const name of plan.facts.otherNames) if (name.length >= 4 && n.includes(norm(name))) problems.push({ kind: "extra_name", value: name });
  const numbers = new Set(plan.facts.numbers);
  for (const num of extractNumbers(text)) {
    const trimmed = num.includes(".") ? num.replace(/0+$/, "").replace(/\.$/, "") : num;
    if (!numbers.has(num) && !numbers.has(trimmed)) problems.push({ kind: "unknown_number", value: num });
  }
  const times = new Set(plan.facts.times);
  for (const t of extractTimes(text)) if (!times.has(t)) problems.push({ kind: "unknown_time", value: t });
  for (const phrase of BANNED_PHRASES) {
    const pn = phraseForm(norm(phrase));
    if (n.includes(norm(phrase)) || np.includes(pn)) problems.push({ kind: "banned_phrase", value: phrase });
  }
  if (plan.includesDemoData && !n.includes("demo data")) problems.push({ kind: "missing_label", value: "DEMO DATA" });
  if ((plan.drill || plan.includesDrillData) && !n.includes("drill")) problems.push({ kind: "missing_label", value: "DRILL" });
  const needsEmergency = Boolean(
    (Array.isArray(plan.steps) && plan.steps.some((s) => s && s.code === "call_emergency"))
    || (Array.isArray(plan.warnings) && plan.warnings.some((w) => w && ["no_active_alerts", "no_cap_coverage", "hazard_unavailable", "shelter_not_checked", "care_not_checked", "needs_transport"].includes(w.code))),
  );
  if (needsEmergency && plan.emergencyNumber && plan.emergencyNumber !== "your local emergency number" && !n.includes(norm(plan.emergencyNumber))) {
    problems.push({ kind: "missing_emergency", value: plan.emergencyNumber });
  }
  if (Array.isArray(plan.attribution) && plan.attribution.length > 0) {
    for (const credit of plan.attribution) {
      if (credit && !n.includes(norm(credit))) problems.push({ kind: "missing_attribution", value: credit });
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Choose the text to show: the model's when it verifies, else the template.
 * @param {unknown} modelText
 * @param {any} plan
 * @param {(plan: any) => string} template
 * @returns {{text: string, source: "model" | "template", problems: VerifyProblem[]}}
 */
export function chooseText(modelText, plan, template) {
  const result = verifyText(modelText, plan);
  return result.ok ? { text: /** @type {string} */ (modelText), source: "model", problems: [] } : { text: template(plan), source: "template", problems: result.problems };
}
