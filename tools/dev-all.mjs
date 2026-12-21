#!/usr/bin/env node
// Start all four Lantern local sites in one terminal (hub + three desks),
// reusing createLocalServer from tools/serve-local.mjs. Press Ctrl+C to stop all four.
//
//   npm run dev
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalServer } from "./serve-local.mjs";
import { loadDotEnv, loadLocalSites, newestMtime } from "./lib/env-loader.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

const frontendSrc = path.join(ROOT, "frontend", "src");
const builtJs = path.join(ROOT, "sites", "hub", "app", "hub.js");
const builtCss = path.join(ROOT, "sites", "hub", "app", "hub.css");
const builtMtime = existsSync(builtJs) && existsSync(builtCss) ? Math.min(statSync(builtJs).mtimeMs, statSync(builtCss).mtimeMs) : 0;
const srcMtime = Math.max(
  newestMtime(frontendSrc),
  existsSync(path.join(ROOT, "frontend", "vite.config.js")) ? statSync(path.join(ROOT, "frontend", "vite.config.js")).mtimeMs : 0,
  existsSync(path.join(ROOT, "frontend", "package.json")) ? statSync(path.join(ROOT, "frontend", "package.json")).mtimeMs : 0
);
if (existsSync(frontendSrc) && (!builtMtime || srcMtime > builtMtime)) {
  console.log("Building frontend UI into sites/hub/app/ ...");
  execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["--prefix", path.join(ROOT, "frontend"), "run", "build"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

loadDotEnv(ROOT);
const SITES = loadLocalSites(ROOT);
const hub = SITES.find((s) => s.dir === "sites/hub");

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
if (hub) console.log(`  Open ONLY http://${hub.host}:${hub.port}/ to use Lantern.\n`);

function shutdown() {
  console.log("\nStopping all 4 Lantern servers...");
  for (const s of servers) s.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
