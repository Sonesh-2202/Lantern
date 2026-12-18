#!/usr/bin/env node
// Validate config/registry.json and each desk it lists. Exits 1 on any problem.
//
//   node tools/validate-registry.mjs
//
// Checks the file's shape (core validateRegistry), then for every desk: the folder exists, its
// agent-manifest.json names the same network, the built network file is there, and a desk whose
// role has an API (shelter, care, hazard) has its api/ folder.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateRegistry } from "../packages/core/src/index.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const registry = JSON.parse(readFileSync(path.join(ROOT, "config", "registry.json"), "utf8"));
const problems = validateRegistry(registry);

for (const desk of registry.desks || []) {
  const folder = path.join(ROOT, desk.folder || "");
  const label = desk.id || "(no id)";
  if (!desk.folder || !existsSync(folder)) {
    problems.push(`${label}: folder ${desk.folder} does not exist`);
    continue;
  }
  const manifestFile = path.join(folder, "agent-manifest.json");
  if (!existsSync(manifestFile)) {
    problems.push(`${label}: no agent-manifest.json in ${desk.folder}`);
    continue;
  }
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const names = (manifest.networks || []).map((n) => n.name);
  if (!names.includes(desk.network)) problems.push(`${label}: its manifest names ${names.join(", ") || "no network"}, not ${desk.network}`);
  if (!existsSync(path.join(folder, `${desk.network}.network.json`))) {
    problems.push(`${label}: ${desk.network}.network.json is not built; run the build step`);
  }
  if (!existsSync(path.join(folder, "api"))) problems.push(`${label}: no api/ folder`);
}

if (problems.length) {
  console.error(`FAILED: ${problems.length} problem(s) in config/registry.json`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OK: ${registry.desks.length} desks in config/registry.json`);
