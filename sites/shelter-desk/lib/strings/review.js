// review.js: the review state of each language's plan text. The owner sets these flags.
// A language stays "unreviewed" until the owner confirms a native-speaker review, and only then
// is its value changed here (to "reviewed"). The plan state, the plan pack and the printable page
// carry the flag, so the front end can show a notice while it is set.
//
// English is the reference text and carries no flag (null).

/** @type {Readonly<Record<string, "unreviewed" | "reviewed" | null>>} */
export const TEXT_REVIEW = Object.freeze({
  en: null,
  de: "unreviewed",
  es: "unreviewed",
  ta: "unreviewed",
  hi: "unreviewed",
});

/**
 * The review state for one plan language.
 * @param {string} lang
 * @returns {{language: string, status: "unreviewed" | "reviewed" | null}}
 */
export function textReviewFor(lang) {
  const status = Object.prototype.hasOwnProperty.call(TEXT_REVIEW, lang) ? TEXT_REVIEW[lang] : "unreviewed";
  return { language: lang, status };
}
