// Phase 0 recon tool: checks whether public hazard feeds can be read cross-origin.
//
// Two passes:
//   1. Node: GET each URL with an Origin header and record Access-Control-Allow-Origin.
//      For index feeds (RSS/Atom), also probe the first linked item (often the CAP file).
//   2. Browser: a real headless Chrome page on http://127.0.0.1 fetch()es each URL in
//      "cors" mode. A browser is the ground truth: it fails with "Failed to fetch" when
//      CORS does not allow the read.
//
// Usage: node tools/probe-cors.mjs [--json out.json]
// Needs Node 22+. Chrome is found via $CHROME or the usual install paths.

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const ORIGIN = "http://127.0.0.1:8799";
const UA = "lantern-recon/0.1 (cors probe; contact: repo owner)";

/** @type {{id:string, label:string, url:string, followFirstItem?:boolean}[]} */
const TARGETS = [
  { id: "wmo-raa-rss", label: "WMO Register of Alerting Authorities (RSS)", url: "https://alertingauthority.wmo.int/rss.xml" },
  { id: "meteoalarm-uk", label: "MeteoAlarm legacy Atom (United Kingdom)", url: "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-united-kingdom", followFirstItem: true },
  { id: "meteoalarm-de", label: "MeteoAlarm legacy Atom (Germany)", url: "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-germany", followFirstItem: true },
  { id: "nws-api", label: "US NWS api.weather.gov active alerts (GeoJSON, CAP fields)", url: "https://api.weather.gov/alerts/active?area=CA" },
  { id: "nws-cap-atom", label: "US NWS legacy CAP Atom (WMO register entry)", url: "https://alerts.weather.gov/cap/us.php?x=0", followFirstItem: true },
  { id: "in-sachet", label: "India NDMA SACHET CAP RSS", url: "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml", followFirstItem: true },
  { id: "in-imd", label: "India IMD CAP RSS (cap-sources S3)", url: "https://cap-sources.s3.amazonaws.com/in-imd-en/rss.xml", followFirstItem: true },
  { id: "de-dwd", label: "Germany DWD CAP RSS", url: "https://www.dwd.de/DWD/warnungen/cap-feed/en/rss.xml", followFirstItem: true },
  { id: "ph-pagasa", label: "Philippines PAGASA CAP feed", url: "https://publicalert.pagasa.dost.gov.ph/feeds/", followFirstItem: true },
  { id: "open-meteo-forecast", label: "Open-Meteo forecast API", url: "https://api.open-meteo.com/v1/forecast?latitude=13.08&longitude=80.27&hourly=precipitation&forecast_days=1" },
  { id: "open-meteo-flood", label: "Open-Meteo flood API (GloFAS river discharge)", url: "https://flood-api.open-meteo.com/v1/flood?latitude=13.08&longitude=80.27&daily=river_discharge&forecast_days=3" },
  { id: "usgs-geojson", label: "USGS earthquakes GeoJSON (all_day)", url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson" },
  { id: "overpass", label: "OpenStreetMap Overpass API", url: "https://overpass-api.de/api/interpreter?data=" + encodeURIComponent("[out:json][timeout:10];node(around:300,13.08,80.27)[amenity];out 1;") },
];

/**
 * Find the first item link in an RSS or Atom document.
 * @param {string} text
 * @param {string} base
 * @returns {string|null}
 */
function firstItemLink(text, base) {
  const item = text.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/i);
  if (!item) return null;
  const block = item[0];
  const capLink = block.match(/<link[^>]*type="application\/cap\+xml"[^>]*href="([^"]+)"/i)
    || block.match(/<link[^>]*href="([^"]+)"[^>]*type="application\/cap\+xml"/i);
  const atom = block.match(/<link[^>]*href="([^"]+)"/i);
  const rss = block.match(/<link>\s*([^<\s]+)\s*<\/link>/i);
  const raw = (capLink || atom || rss || [])[1];
  if (!raw) return null;
  try { return new URL(raw.replace(/&amp;/g, "&"), base).href; } catch { return null; }
}

/**
 * GET one URL from Node with an Origin header.
 * @param {string} url
 */
async function nodeProbe(url) {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { Origin: ORIGIN, "User-Agent": UA, Accept: "*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(25000),
    });
    const body = await response.text();
    return {
      status: response.status,
      finalUrl: response.url,
      acao: response.headers.get("access-control-allow-origin"),
      contentType: response.headers.get("content-type"),
      cacheControl: response.headers.get("cache-control"),
      bytes: body.length,
      ms: Date.now() - started,
      body,
    };
  } catch (error) {
    return { status: 0, error: String(error?.cause?.code || error?.name || error), ms: Date.now() - started };
  }
}

/**
 * The page Chrome loads. It fetches each URL in cors mode and prints the results as JSON.
 * @param {string[]} urls
 */
function probePage(urls) {
  return `<!doctype html><meta charset="utf-8"><title>probe</title><pre id="out">pending</pre>
<script type="module">
const urls = ${JSON.stringify(urls)};
const results = {};
await Promise.all(urls.map(async (url) => {
  const started = performance.now();
  try {
    const r = await fetch(url, { mode: "cors", credentials: "omit", signal: AbortSignal.timeout(25000) });
    const text = await r.text();
    results[url] = { ok: true, status: r.status, bytes: text.length, ms: Math.round(performance.now() - started) };
  } catch (e) {
    results[url] = { ok: false, error: String(e && e.message || e), ms: Math.round(performance.now() - started) };
  }
}));
document.getElementById("out").textContent = "RESULTS" + JSON.stringify(results) + "END";
</script>`;
}

/** @returns {string|null} */
function findChrome() {
  const candidates = [
    process.env.CHROME,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  return candidates.find((p) => existsSync(/** @type {string} */ (p))) || null;
}

/**
 * Run the browser pass.
 * @param {string[]} urls
 * @returns {Promise<Record<string, any>|null>}
 */
async function browserProbe(urls) {
  const chrome = findChrome();
  if (!chrome) return null;
  const html = probePage(urls);
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(8799, "127.0.0.1", () => resolve(undefined)));
  try {
    const out = await new Promise((resolve, reject) => {
      const child = spawn(chrome, [
        "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
        `--user-data-dir=${process.env.TEMP || "/tmp"}/lantern-cors-probe`,
        "--virtual-time-budget=60000", "--dump-dom", `${ORIGIN}/probe.html`,
      ]);
      let stdout = "";
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.on("error", reject);
      child.on("close", () => resolve(stdout));
    });
    const match = String(out).match(/RESULTS([\s\S]*?)END/);
    return match ? JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&")) : null;
  } finally {
    server.close();
  }
}

const rows = [];
for (const target of TARGETS) {
  const result = await nodeProbe(target.url);
  rows.push({ ...target, kind: "feed", node: { ...result, body: undefined } });
  if (target.followFirstItem && result.body) {
    const link = firstItemLink(result.body, result.finalUrl || target.url);
    if (link) {
      const item = await nodeProbe(link);
      rows.push({ id: `${target.id}:item`, label: `${target.label}: first item`, url: link, kind: "item", node: { ...item, body: undefined } });
    }
  }
}

const browser = await browserProbe(rows.map((r) => r.url));
for (const row of rows) row.browser = browser ? browser[row.url] || null : "chrome not found";

console.log("| id | node status | ACAO header | browser fetch | url |");
console.log("|---|---|---|---|---|");
for (const row of rows) {
  const b = row.browser;
  const browserText = !b ? "n/a" : typeof b === "string" ? b : b.ok ? `ok ${b.status}` : `blocked (${b.error})`;
  console.log(`| ${row.id} | ${row.node.status || row.node.error} | ${row.node.acao ?? "(none)"} | ${browserText} | ${row.url} |`);
}
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0 && process.argv[jsonIndex + 1]) {
  writeFileSync(process.argv[jsonIndex + 1], JSON.stringify({ probedAt: new Date().toISOString(), origin: ORIGIN, rows }, null, 2));
}
