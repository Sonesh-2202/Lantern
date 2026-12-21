import { UI_EN } from "./en.js";
import { UI_DE } from "./de.js";
import { UI_ES } from "./es.js";
import { UI_TA } from "./ta.js";
import { UI_HI } from "./hi.js";

export const SUPPORTED_UI_LANGS = [
  { code: "en", label: "English", reviewed: true },
  { code: "de", label: "Deutsch", reviewed: false },
  { code: "es", label: "Español", reviewed: false },
  { code: "ta", label: "தமிழ்", reviewed: false },
  { code: "hi", label: "हिन्दी", reviewed: false },
];

const CATALOGS = { en: UI_EN, de: UI_DE, es: UI_ES, ta: UI_TA, hi: UI_HI };

export function uiKeyCount() {
  return Object.keys(UI_EN).length;
}

export function isLangReviewed(lang) {
  return lang === "en";
}

export function getUiText(lang, key) {
  const dict = CATALOGS[lang] || UI_EN;
  return dict[key] ?? UI_EN[key] ?? key;
}
