#!/usr/bin/env node
// Make a printable poster for each organisation in config/orgs.json: its name, its muster
// points, its key contacts, and a QR code to its desk URL.
//
//   node sites/desk-template/tools/make-poster.mjs [--org <id>] [--out dist/posters]   (or npm run poster)
//
// Exits 1 if config/orgs.json does not check against the registry (config/registry.json at the repository root). Output is
// plain HTML with inline SVG, so it prints from any browser with no network.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { posterHtml, validateOrgs } from "./lib/posters.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO = path.resolve(ROOT, "..", "..");
const args = process.argv.slice(2);
const opt = (/** @type {string} */ name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const only = opt("--org");
const outDir = path.resolve(opt("--out") || path.join(REPO, "dist", "posters"));

const config = JSON.parse(readFileSync(path.join(ROOT, "config", "orgs.json"), "utf8"));
const registry = JSON.parse(readFileSync(path.join(REPO, "config", "registry.json"), "utf8"));
const checked = validateOrgs(config, registry);
if (!checked.ok) {
  console.error(`FAILED: config/orgs.json has ${checked.errors.length} problem(s)`);
  for (const e of checked.errors) console.error(`  - ${e}`);
  process.exit(1);
}
const orgs = only ? checked.orgs.filter((o) => o.id === only) : checked.orgs;
if (!orgs.length) {
  console.error(only ? `no organisation with id "${only}" in config/orgs.json` : "no organisations to make posters for");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
for (const org of orgs) {
  const file = path.join(outDir, `${org.id}.html`);
  writeFileSync(file, await posterHtml(org));
  console.log(`OK: ${path.relative(REPO, file)} (QR to ${org.url})`);
}
