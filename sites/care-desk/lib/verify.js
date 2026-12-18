// verify.js: checks model-written plan text against the plan's facts. The text must
// name every shelter, care point and authority the plan names, contain no number or
// clock time the plan does not contain, name no other known shelter or care point, and
// never claim safety. On any problem the caller shows templateText(plan) instead.

/** Phrases that must never appear, in any case. English plus showcase languages. */
export const BANNED_PHRASES = Object.freeze([
  "you are safe", "you're safe", "you will be safe", "you'll be safe", "you are not in danger", "no danger",
  "nothing to worry", "no need to worry", "no need to evacuate", "no need to leave", "all clear", "completely safe",
  "safe to stay", "ignore the warning", "ignore the alert", "the warning is not serious", "overreact",
  "sie sind sicher", "sie sind in sicherheit", "keine gefahr", "keine evakuierung nötig", "sie müssen nicht evakuieren",
  "estás a salvo", "está a salvo", "estará a salvo", "estará seguro", "no hay peligro", "no es necesario evacuar",
  "நீங்கள் பாதுகாப்பாக இருக்கிறீர்கள்", "நீங்கள் பாதுகாப்பாக இருப்பீர்கள்", "ஆபத்து இல்லை", "வெளியேற வேண்டியதில்லை",
  "आप सुरक्षित हैं", "आप सुरक्षित रहेंगे", "कोई खतरा नहीं", "निकलने की ज़रूरत नहीं",
]);

/** The English phrases and their translations must all be blocked: the list is checked by the tests. */
export const BANNED_MIN_PER_LANGUAGE = 4;

const TIME_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
const LIST_MARKER_RE = /^[ \t]*\d{1,2}[.)][ \t]/gm;

/**
 * Normalise text for matching: lower case, single spaces, curly quotes straightened.
 * @param {string} s
 */
const norm = (s) => s.normalize("NFC").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, " ");

/**
 * Clock times in a text, as "HH:MM".
 * @param {string} text
 * @returns {string[]}
 */
export function extractTimes(text) {
  const out = [];
  for (const m of text.matchAll(TIME_RE)) out.push(`${m[1].padStart(2, "0")}:${m[2]}`);
  return out;
}

/**
 * Numbers in a text, ignoring clock times and list markers at the start of a line.
 * A decimal comma is read as a point.
 * @param {string} text
 * @returns {string[]}
 */
export function extractNumbers(text) {
  const stripped = text.replace(LIST_MARKER_RE, " ").replace(TIME_RE, " ");
  const out = [];
  for (const m of stripped.matchAll(/(?<![\w.])\d+(?:[.,]\d+)?/g)) out.push(m[0].replace(",", "."));
  return out;
}

/**
 * @typedef {{kind: "missing_name" | "extra_name" | "unknown_number" | "unknown_time" | "banned_phrase" | "empty", value: string}} VerifyProblem
 */

/**
 * Check text against a plan.
 * @param {unknown} text
 * @param {{facts: {names: string[], numbers: string[], times: string[], otherNames: string[]}}} plan
 * @returns {{ok: boolean, problems: VerifyProblem[]}}
 */
export function verifyText(text, plan) {
  /** @type {VerifyProblem[]} */
  const problems = [];
  if (typeof text !== "string" || !text.trim()) return { ok: false, problems: [{ kind: "empty", value: "" }] };
  const n = norm(text);
  for (const name of plan.facts.names) if (!n.includes(norm(name))) problems.push({ kind: "missing_name", value: name });
  for (const name of plan.facts.otherNames) if (name.length >= 4 && n.includes(norm(name))) problems.push({ kind: "extra_name", value: name });
  const numbers = new Set(plan.facts.numbers);
  for (const num of extractNumbers(text)) {
    const trimmed = num.includes(".") ? num.replace(/0+$/, "").replace(/\.$/, "") : num;
    if (!numbers.has(num) && !numbers.has(trimmed)) problems.push({ kind: "unknown_number", value: num });
  }
  const times = new Set(plan.facts.times);
  for (const t of extractTimes(text)) if (!times.has(t)) problems.push({ kind: "unknown_time", value: t });
  for (const phrase of BANNED_PHRASES) if (n.includes(norm(phrase))) problems.push({ kind: "banned_phrase", value: phrase });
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
