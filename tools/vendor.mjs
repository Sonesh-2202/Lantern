#!/usr/bin/env node
// Copy the shared code and data into each static site, so every site is plain files.
//
//   node tools/vendor.mjs [--check] [--agentic-web <path>] [--site <dir>]...
//
// Each site under sites/ with an api/ folder gets:
//   lib/        packages/core/src (the shared domain code)
//   server-kit/ packages/server-kit (shared serverless helpers: env, http, overpass, store)
//   data/       config/regions.json and data/wmo-register.rss.xml
//   runtime/    the agent runtime, unchanged, from the challenge repo (../agentic-web)
// --check changes nothing. It exits 1 when any vendored copy differs from its source, so
// CI fails on a copy that someone edited by hand.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const check = args.includes("--check");
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const AGENTIC = path.resolve(opt("--agentic-web") || path.join(ROOT, "..", "agentic-web"));
const RUNTIME = path.join(AGENTIC, "skills", "agentify-website", "runtime");
const sitesArg = args.flatMap((a, i) => (a === "--site" ? [path.resolve(args[i + 1])] : []));

/**
 * The sites to vendor into: each folder under sites/ with an api/ folder, or --site names.
 * @returns {string[]}
 */
function sites() {
  if (sitesArg.length) return sitesArg;
  const base = path.join(ROOT, "sites");
  if (!existsSync(base)) return [];
  return readdirSync(base).map((n) => path.join(base, n)).filter((d) => statSync(d).isDirectory() && existsSync(path.join(d, "api")));
}

/**
 * The copies one site needs, as {from, to, file}.
 * @param {string} site
 * @returns {{from: string, to: string, file: boolean}[]}
 */
function plan(site) {
  return [
    { from: path.join(ROOT, "packages", "core", "src"), to: path.join(site, "lib"), file: false },
    { from: path.join(ROOT, "packages", "server-kit"), to: path.join(site, "server-kit"), file: false },
    { from: path.join(ROOT, "config", "regions.json"), to: path.join(site, "data", "regions.json"), file: true },
    { from: path.join(ROOT, "data", "wmo-register.rss.xml"), to: path.join(site, "data", "wmo-register.rss.xml"), file: true },
    { from: RUNTIME, to: path.join(site, "runtime"), file: false },
  ];
}

/**
 * List every file under a folder as relative paths, sorted.
 * @param {string} dir
 * @param {string} [rel]
 * @returns {string[]}
 */
function listFiles(dir, rel = "") {
  const out = [];
  for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(dir, r));
    else out.push(r);
  }
  return out.sort();
}

/**
 * Compare one copy with its source. Returns the differences, empty when equal.
 * @param {{from: string, to: string, file: boolean}} item
 * @returns {string[]}
 */
function differences(item) {
  if (!existsSync(item.from)) return [`source missing: ${item.from}`];
  if (item.file) {
    if (!existsSync(item.to)) return [`not vendored: ${item.to}`];
    return readFileSync(item.from).equals(readFileSync(item.to)) ? [] : [`differs: ${item.to}`];
  }
  if (!existsSync(item.to)) return [`not vendored: ${item.to}`];
  const want = listFiles(item.from);
  const have = listFiles(item.to);
  const out = [];
  for (const f of want) {
    if (!have.includes(f)) out.push(`missing: ${path.join(item.to, f)}`);
    else if (!readFileSync(path.join(item.from, f)).equals(readFileSync(path.join(item.to, f)))) out.push(`differs: ${path.join(item.to, f)}`);
  }
  for (const f of have) if (!want.includes(f)) out.push(`extra (not in source): ${path.join(item.to, f)}`);
  return out;
}

let failed = 0;
for (const site of sites()) {
  for (const item of plan(site)) {
    if (check) {
      const diffs = differences(item);
      for (const d of diffs) console.log(`  ${d}`);
      if (diffs.length) failed += 1;
      else console.log(`OK  ${path.relative(ROOT, item.to)}`);
    } else {
      if (!item.file) rmSync(item.to, { recursive: true, force: true });
      cpSync(item.from, item.to, { recursive: !item.file });
      console.log(`copied ${path.relative(ROOT, item.from)} -> ${path.relative(ROOT, item.to)}`);
    }
  }
}
if (check && failed) {
  console.error(`FAILED: ${failed} vendored copy(ies) differ from source. Run: node tools/vendor.mjs`);
  process.exit(1);
}
