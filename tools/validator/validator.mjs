// validator.mjs: the page's controller. Reads the pasted or chosen file, checks it with
// checks.mjs, and shows the problems as text. Nothing is sent anywhere: the only network
// reads are the two schema files, from this same site.

import { checkDocument } from "./checks.mjs";

const SCHEMA_FILES = {
  shelters: "../../sites/shelter-desk/data/shelters.schema.json",
  care: "../../sites/care-desk/data/care.schema.json",
};

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Promise<Record<string, unknown>> | null} */
let schemas = null;

/** The two schema files, loaded once. A failed load can be retried. */
function loadSchemas() {
  if (!schemas) {
    schemas = Promise.all(Object.entries(SCHEMA_FILES).map(async ([name, url]) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      return [name, await response.json()];
    })).then((pairs) => Object.fromEntries(pairs)).catch((error) => {
      schemas = null;
      throw error;
    });
  }
  return schemas;
}

/**
 * Show a result. Text goes in with textContent, never as markup.
 * @param {string[]} lines
 * @param {boolean} ok
 */
function show(lines, ok) {
  const box = $("result");
  box.replaceChildren();
  const panel = document.createElement("div");
  panel.className = ok ? "ok" : "bad";
  if (lines.length === 1) {
    panel.textContent = lines[0];
  } else {
    const heading = document.createElement("p");
    heading.textContent = `${lines.length} problems to fix:`;
    const list = document.createElement("ul");
    for (const line of lines) {
      const item = document.createElement("li");
      item.textContent = line;
      list.append(item);
    }
    panel.append(heading, list);
  }
  box.append(panel);
}

async function run() {
  const text = /** @type {HTMLTextAreaElement} */ ($("text")).value.trim();
  if (!text) {
    show(["Paste a file, or choose one, first."], false);
    return;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    show([`This is not valid JSON: ${/** @type {Error} */ (error).message}. Look for a missing comma, quote or bracket near the position it names.`], false);
    return;
  }
  let loaded;
  try {
    loaded = await loadSchemas();
  } catch (error) {
    show([`The schemas could not be loaded (${/** @type {Error} */ (error).message}). Serve the lantern folder over http, as the note on this page explains.`], false);
    return;
  }
  const result = checkDocument(data, loaded);
  if (result.problems.length === 0) {
    const what = result.kind === "shelters" ? "shelters" : "care resources";
    show([`OK: ${result.records} ${what} in ${result.areas} areas. No problems found.`], true);
  } else {
    show(result.problems, false);
  }
}

$("check").addEventListener("click", () => { run(); });
/** @type {HTMLInputElement} */ ($("file")).addEventListener("change", async (event) => {
  const file = /** @type {HTMLInputElement} */ (event.target).files?.[0];
  if (!file) return;
  /** @type {HTMLTextAreaElement} */ ($("text")).value = await file.text();
  run();
});
