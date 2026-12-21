// Shared helpers for local dev/serve scripts (zero hardcoded origins or ports).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Load key=value pairs from <root>/.env into process.env without overwriting existing vars.
 * Never logs values.
 * @param {string} root
 */
export function loadDotEnv(root) {
  const file = path.join(root, ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

/**
 * Read local site hosts and ports from config/environments/local.json.
 * @param {string} root
 */
export function loadLocalSites(root) {
  const local = JSON.parse(readFileSync(path.join(root, "config", "environments", "local.json"), "utf8"));
  const parseOrigin = (/** @type {string} */ origin) => {
    const u = new URL(origin);
    return { host: u.hostname, port: Number(u.port || (u.protocol === "https:" ? 443 : 80)) };
  };
  return [
    { name: "Lantern Hazard Desk", dir: "sites/hazard-desk", ...parseOrigin(local.desks.hazard.origin), role: "Official alerts, flood outlook, earthquakes" },
    { name: "Lantern Shelter Desk", dir: "sites/shelter-desk", ...parseOrigin(local.desks.shelter.origin), role: "Shelters matched to access needs (DEMO / OSM)" },
    { name: "Lantern Care Desk", dir: "sites/care-desk", ...parseOrigin(local.desks.care.origin), role: "Hospitals, pharmacies, oxygen, backup power" },
    { name: "Lantern Hub (main app)", dir: "sites/hub", ...parseOrigin(local.hub.origin), role: "Landing page, consent cards, plan builder, ledger" },
  ];
}

/**
 * Recursively find the newest file mtime (ms) inside dir.
 * @param {string} dir
 * @returns {number}
 */
export function newestMtime(dir) {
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
