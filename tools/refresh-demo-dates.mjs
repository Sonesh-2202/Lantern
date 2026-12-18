#!/usr/bin/env node
// Refresh the lastUpdated dates of the DEMO records, so the freshness logic shows realistic
// data on the day of judging. Run it at build time, before deploying:
//
//   node tools/refresh-demo-dates.mjs [--now 2027-01-11T09:00:00Z] [--dry-run]
//
// Only records with source "demo" change, and each must be named "DEMO DATA: ...". Community
// and OpenStreetMap records are never touched. The ages are spread over fresh, stale and very
// stale, so every freshness flag shows on the demo. The changed files keep their shape.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

/** Ages in hours for successive demo records: fresh (under 24 h), stale (24 to 72 h), very stale (over 72 h). */
export const DEMO_AGES_HOURS = Object.freeze([2, 6, 18, 30, 80]);

/** The files that hold demo records, and the list each one keeps its records in. */
export const DEMO_FILES = Object.freeze([
  { file: "sites/shelter-desk/data/shelters.json", list: "shelters" },
  { file: "sites/care-desk/data/care.json", list: "resources" },
]);

/**
 * New copies of the records with the DEMO dates set. Pure: no file access.
 * @param {{source?: string, name?: string, id?: string, lastUpdated?: string | null}[]} records
 * @param {{now: number}} options  epoch milliseconds
 * @returns {{records: any[], changed: number}}
 */
export function refreshDemoDates(records, { now }) {
  if (!Number.isFinite(now)) throw new Error("now must be a valid date");
  let changed = 0;
  let demoIndex = 0;
  const out = records.map((record) => {
    if (record.source !== "demo") return structuredClone(record);
    if (!String(record.name || "").startsWith("DEMO DATA:")) {
      throw new Error(`demo record "${record.id}" is not named "DEMO DATA: ..."; refusing to change its date`);
    }
    const age = DEMO_AGES_HOURS[demoIndex % DEMO_AGES_HOURS.length];
    demoIndex += 1;
    changed += 1;
    const stamp = new Date(Math.floor(now / 60_000) * 60_000 - age * 3_600_000).toISOString();
    return { ...structuredClone(record), lastUpdated: stamp };
  });
  return { records: out, changed };
}

/**
 * The CLI. Returns the summary lines; writes the files unless --dry-run.
 * @param {string[]} argv
 */
export function run(argv) {
  const opt = (/** @type {string} */ name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const nowText = opt("--now");
  const now = nowText ? Date.parse(nowText) : Date.now();
  const dryRun = argv.includes("--dry-run");
  const lines = [];
  for (const { file, list } of DEMO_FILES) {
    const full = path.join(ROOT, file);
    const doc = JSON.parse(readFileSync(full, "utf8"));
    const { records, changed } = refreshDemoDates(doc[list] || [], { now });
    if (!dryRun && changed) writeFileSync(full, `${JSON.stringify({ ...doc, [list]: records }, null, 2)}\n`);
    lines.push(`${dryRun ? "would set" : "set"} ${changed} DEMO date(s) in ${file} to ${new Date(now).toISOString()} minus ${DEMO_AGES_HOURS.join(", ")} h`);
  }
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    for (const line of run(process.argv.slice(2))) console.log(`OK: ${line}`);
  } catch (error) {
    console.error(`FAILED: ${/** @type {Error} */ (error).message}`);
    process.exit(1);
  }
}
