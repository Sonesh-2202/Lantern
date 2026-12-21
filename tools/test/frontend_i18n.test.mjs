// Parity check for frontend UI translation catalogs (frontend/src/i18n/*.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { UI_EN } from "../../frontend/src/i18n/en.js";
import { UI_DE } from "../../frontend/src/i18n/de.js";
import { UI_ES } from "../../frontend/src/i18n/es.js";
import { UI_TA } from "../../frontend/src/i18n/ta.js";
import { UI_HI } from "../../frontend/src/i18n/hi.js";

const CATALOGS = { en: UI_EN, de: UI_DE, es: UI_ES, ta: UI_TA, hi: UI_HI };
const placeholders = (text) => [...String(text).matchAll(/\{[a-zA-Z0-9_]+\}/g)].map((m) => m[0]).sort();

test("frontend i18n: all 5 languages have identical keys, non-empty values, and matching placeholders", () => {
  const enKeys = Object.keys(UI_EN).sort();
  assert.ok(enKeys.length > 0, "UI_EN must contain keys");

  for (const [lang, catalog] of Object.entries(CATALOGS)) {
    const keys = Object.keys(catalog).sort();
    assert.deepEqual(keys, enKeys, `${lang} keys differ from en`);
    for (const key of enKeys) {
      const value = catalog[key];
      assert.equal(typeof value, "string", `${lang}.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${lang}.${key} must not be empty`);
      assert.deepEqual(
        placeholders(value),
        placeholders(UI_EN[key]),
        `${lang}.${key} placeholders differ from en`
      );
    }
  }
});
