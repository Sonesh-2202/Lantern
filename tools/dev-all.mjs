#!/usr/bin/env node
// Start all four Lantern local sites in one terminal (hub + three desks),
// reusing createLocalServer from tools/serve-local.mjs. Press Ctrl+C to stop all four.
//
//   npm run dev
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalServer } from "./serve-local.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function newestMtime(dir) {
  let max = 0;
  if (!existsSync(dir)) return max;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = newestMtime(full);
      if (sub > max) max = sub;
    } else {
      const t = statSync(full).mtimeMs;
      if (t > max) max = t;
    }
  }
  return max;
}

const frontendSrc = path.join(ROOT, "frontend", "src");
const builtBundle = path.join(ROOT, "sites", "hub", "app", "hub.js");
const builtMtime = existsSync(builtBundle) ? statSync(builtBundle).mtimeMs : 0;
if (existsSync(frontendSrc) && (!builtMtime || newestMtime(frontendSrc) > builtMtime)) {
  console.log("Building frontend UI into sites/hub/app/ ...");
  execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["--prefix", path.join(ROOT, "frontend"), "run", "build"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const SITES = [
  { name: "Lantern Hazard Desk", dir: "sites/hazard-desk", host: "localhost", port: 8790, role: "Official alerts, flood outlook, earthquakes" },
  { name: "Lantern Shelter Desk", dir: "sites/shelter-desk", host: "localhost", port: 8792, role: "Shelters matched to access needs (DEMO / OSM)" },
  { name: "Lantern Care Desk", dir: "sites/care-desk", host: "localhost", port: 8793, role: "Hospitals, pharmacies, oxygen, backup power" },
  { name: "Lantern Hub (main app)", dir: "sites/hub", host: "127.0.0.1", port: 8794, role: "Landing page, consent cards, plan builder, ledger" },
];

const servers = [];

for (const site of SITES) {
  const server = createLocalServer(path.join(ROOT, site.dir));
  server.on("error", (err) => {
    console.error(`[${site.name}] failed on ${site.host}:${site.port}: ${err.message}`);
  });
  server.listen(site.port, site.host, () => {
    console.log(`  http://${site.host}:${site.port}/  —  ${site.name} (${site.role})`);
  });
  servers.push(server);
}

console.log("\nLantern local stack starting (press Ctrl+C to stop all 4):");
console.log("  Open ONLY http://127.0.0.1:8794/ to use Lantern.\n");

function shutdown() {
  console.log("\nStopping all 4 Lantern servers...");
  for (const s of servers) s.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
