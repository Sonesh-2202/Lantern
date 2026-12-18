// Translated plan strings: every key in every language, no empty or copied values unless
// intentionally marked, the same placeholders, and no unsafe phrase in any language.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PLAN_LANGUAGES, INTENTIONALLY_SAME, STRING_KEYS, TABLE_FOR, tr, planLanguage, ageText,
  verifyText, BANNED_PHRASES, templateText, classifySituation, buildPlan, validateHousehold,
} from "../src/index.js";
import { richHousehold } from "./helpers.mjs";
import { NOW, hazardFacts, shelterFacts, careFacts } from "./scenario.mjs";

const CHENNAI_REGION = { timeZone: "Asia/Kolkata", emergencyNumber: "112" };
const household = () => { const v = validateHousehold(richHousehold()); if (!v.ok) throw new Error("household"); return v.household; };

/** A full plan whose household prefers `lang`. */
function planIn(lang, situation = "Water is rising in our street") {
  const v = validateHousehold(richHousehold({ preferredLanguage: lang }));
  if (!v.ok) throw new Error("household");
  return buildPlan({
    now: NOW, household: v.household, triage: classifySituation(situation, { powerDependent: 1 }),
    hazards: hazardFacts().facts, shelters: shelterFacts().facts, care: careFacts().facts, region: CHENNAI_REGION,
  });
}

/** @param {string} key @param {string} value */
const placeholders = (value) => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("i18n: the plan languages are en, de, es, ta and hi", () => {
  assert.deepEqual([...PLAN_LANGUAGES], ["en", "de", "es", "ta", "hi"]);
  for (const lang of PLAN_LANGUAGES) assert.ok(TABLE_FOR(lang), lang);
});

test("i18n: every key exists in every language, and no extra keys", () => {
  for (const lang of PLAN_LANGUAGES) {
    const keys = Object.keys(TABLE_FOR(lang)).sort();
    const missing = STRING_KEYS.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !STRING_KEYS.includes(k));
    assert.deepEqual(missing, [], `${lang} is missing keys`);
    assert.deepEqual(extra, [], `${lang} has keys that English does not`);
  }
});

test("i18n: no value is empty", () => {
  for (const lang of PLAN_LANGUAGES) for (const key of STRING_KEYS) {
    const value = TABLE_FOR(lang)[key];
    assert.equal(typeof value, "string", `${lang} ${key}`);
    assert.ok(value.trim().length > 0, `${lang} ${key} is empty`);
  }
});

test("i18n: no value is copied from English unless the key is intentionally marked", () => {
  for (const key of INTENTIONALLY_SAME.keys()) assert.ok(STRING_KEYS.includes(key), `marked key does not exist: ${key}`);
  for (const lang of PLAN_LANGUAGES.filter((l) => l !== "en")) for (const key of STRING_KEYS) {
    if (INTENTIONALLY_SAME.has(key)) continue;
    assert.notEqual(TABLE_FOR(lang)[key], TABLE_FOR("en")[key], `${lang} ${key} is still English`);
  }
});

test("i18n: every language uses the same placeholders as English", () => {
  for (const lang of PLAN_LANGUAGES) for (const key of STRING_KEYS) {
    assert.equal(placeholders(TABLE_FOR(lang)[key]), placeholders(TABLE_FOR("en")[key]), `${lang} ${key}`);
  }
});

test("i18n: planLanguage keeps the five languages and falls back to English", () => {
  assert.equal(planLanguage("de-AT"), "de");
  assert.equal(planLanguage("ta"), "ta");
  assert.equal(planLanguage("hi-IN"), "hi");
  assert.equal(planLanguage("fr"), "en");
  assert.equal(planLanguage("pt-BR"), "en");
  assert.equal(planLanguage(null), "en");
});

test("i18n: placeholders are filled, missing ones become empty, and unknown keys are refused", () => {
  assert.equal(tr("en", "step.leaveBy", { time: "14:05" }), "Leave by 14:05.");
  assert.equal(tr("de", "step.leaveBy", {}), "Brechen Sie spätestens um  auf.");
  assert.throws(() => tr("en", "no.such.key"), /unknown plan string/);
});

test("i18n: age in words in every language", () => {
  assert.equal(ageText("en", 0.5), "30 min");
  assert.equal(ageText("en", 9), "9 h");
  assert.equal(ageText("en", 50), "2 days");
  assert.equal(ageText("en", null), "unknown age");
  for (const lang of PLAN_LANGUAGES) assert.notEqual(ageText(lang, 50), "", lang);
});

test("i18n: every language's plan passes verify.js and contains no unsafe phrase", () => {
  for (const lang of PLAN_LANGUAGES) {
    const plan = planIn(lang);
    assert.equal(plan.textLanguage, lang);
    const text = templateText(plan);
    const check = verifyText(text, plan);
    assert.deepEqual(check.problems, [], `${lang}: ${JSON.stringify(check.problems)}`);
    for (const phrase of BANNED_PHRASES) assert.equal(text.toLowerCase().includes(phrase), false, `${lang}: ${phrase}`);
  }
});

test("i18n: the rendered text is in the plan language, with its own section titles", () => {
  const titles = { en: "Steps:", de: "Schritte:", es: "Pasos:", ta: "படிகள்:", hi: "कदम:" };
  for (const lang of PLAN_LANGUAGES) {
    const text = templateText(planIn(lang));
    assert.ok(text.includes(titles[lang]), `${lang} title`);
    for (const other of PLAN_LANGUAGES.filter((l) => l !== lang && l !== "en")) {
      assert.equal(text.includes(titles[other]), false, `${lang} text shows ${other} title`);
    }
  }
  assert.match(templateText(planIn("de")), /Lantern-Plan, /);
  assert.match(templateText(planIn("hi")), /Lantern योजना/);
});

test("i18n: templateText can render any plan in any language, for the printable pack", () => {
  const plan = planIn("en");
  for (const lang of PLAN_LANGUAGES) assert.equal(verifyText(templateText(plan, lang), plan).ok, true, lang);
});

test("i18n: each language blocks its own unsafe phrases, through verify.js", () => {
  const plan = planIn("en");
  const samples = {
    de: "Sie sind in Sicherheit, bleiben Sie.",
    es: "Estará a salvo aquí.",
    ta: "நீங்கள் பாதுகாப்பாக இருப்பீர்கள்.",
    hi: "आप सुरक्षित रहेंगे।",
  };
  for (const [lang, sample] of Object.entries(samples)) {
    const r = verifyText(sample, plan);
    assert.equal(r.ok, false, lang);
    assert.ok(r.problems.some((p) => p.kind === "banned_phrase"), `${lang}: ${JSON.stringify(r.problems)}`);
  }
  assert.ok(BANNED_PHRASES.length >= 30, "the banned list covers all five languages");
});
