#!/usr/bin/env node
// Refresh the bundled WMO Register of Alerting Authorities snapshot.
//
//   node tools/snapshot-wmo.mjs [--url <rss url>]
//
// Fetches the register, checks that core parses it, then writes data/wmo-register.rss.xml
// and data/wmo-register.meta.json (source, time, SHA-256, counts). Run it daily; the hub and
// the desk use the bundled copy, never the network, when they verify an alert. Exits 1
// if the download does not parse, so a bad snapshot never replaces a good one.
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAlertingRegister } from "../packages/core/src/index.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "https://alertingauthority.wmo.int/rss.xml";

const response = await fetch(url, { headers: { accept: "application/rss+xml, text/xml" }, signal: AbortSignal.timeout(60_000) });
if (!response.ok) {
  console.error(`FAILED: ${url} answered ${response.status}`);
  process.exit(1);
}
const xml = await response.text();
const parsed = parseAlertingRegister(xml);
if (!parsed.ok) {
  console.error(`FAILED: the download does not parse: ${parsed.errors.join("; ")}`);
  process.exit(1);
}
const withFeeds = parsed.authorities.filter((a) => a.feeds.length > 0).length;
if (parsed.authorities.length < 100) {
  console.error(`FAILED: only ${parsed.authorities.length} authorities; refusing to replace the snapshot`);
  process.exit(1);
}
const dir = path.join(ROOT, "data");
mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, "wmo-register.rss.xml"), xml);
const meta = {
  source: url,
  fetchedAt: new Date().toISOString(),
  sha256: createHash("sha256").update(xml).digest("hex"),
  bytes: Buffer.byteLength(xml),
  authorities: parsed.authorities.length,
  authoritiesWithFeeds: withFeeds,
  registerUpdated: parsed.updated,
};
writeFileSync(path.join(dir, "wmo-register.meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
console.log(`OK: ${meta.authorities} authorities (${withFeeds} with feeds), sha256 ${meta.sha256.slice(0, 12)}`);
