// GET /api/alerts?cell=<geohash>
//
// The desk's feed. For one area cell (about 1 to 5 km) it fetches the official alert feeds
// that cover it, plus the Open-Meteo river model and the USGS earthquake summary. It
// normalises them with the shared core in lib/ and returns hazard_facts as JSON.
//
// Only the cell reaches this server. The feed URL that each alert came from is kept, with
// its query string removed, so the hub can check it against the WMO register. The
// hub makes its own verdict; this desk never says "verified".
//
// Cache: the CDN keeps a complete answer for 5 minutes, and serves a stale one for up to
// 10 more while it refreshes. An answer with a failed source is kept for 1 minute.

import { readFileSync } from "node:fs";
import {
  alertsForPoint, DRILL_SCENARIOS, drillFacts, fillUrl, floodOutlook, fromNwsFeature, geohashDecode, isGeohash,
  makeDemoAlert, nearbyQuakes, parseCap, parseCapIndex, routeSources, toHazardFacts,
} from "../lib/index.js";

const TIMEOUT_MS = 12000;
// Alert files are fetched a few at a time. In parallel, large files from one host timed out.
const ITEM_CONCURRENCY = 3;
const MAX_CHARS = 2_000_000;
const MAX_ITEMS_PER_FEED = 10;
const USER_AGENT = "lantern-hazard-desk/0.2 (+https://github.com/Sonesh-2202/Lantern)";
const CACHE_COMPLETE = { "Cache-Control": "public, max-age=60", "CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" };
const CACHE_PARTIAL = { "Cache-Control": "public, max-age=30", "CDN-Cache-Control": "public, s-maxage=60" };

/**
 * @typedef {{status: number, body: unknown, headers: Record<string, string>}} Answer
 * @typedef {(url: string, init?: RequestInit) => Promise<Response>} FetchLike
 */

/**
 * Fetch text with a timeout and a size limit. Throws on any failure.
 * @param {FetchLike} fetchImpl
 * @param {string} url
 * @param {string} accept
 * @returns {Promise<string>}
 */
async function getText(fetchImpl, url, accept) {
  const response = await fetchImpl(url, {
    headers: { accept, "user-agent": USER_AGENT },
    credentials: "omit",
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`redirect refused (HTTP ${response.status})`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.length > MAX_CHARS) { await reader.cancel().catch(() => {}); throw new Error("response too large"); }
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return text;
  }
  const text = await response.text();
  if (text.length > MAX_CHARS) throw new Error("response too large");
  return text;
}

/**
 * @param {FetchLike} fetchImpl
 * @param {string} url
 * @returns {Promise<any>}
 */
async function getJson(fetchImpl, url) {
  return JSON.parse(await getText(fetchImpl, url, "application/json"));
}

/**
 * A feed URL with its query string removed. Coordinates never leave the desk this way.
 * @param {string} url
 * @returns {string}
 */
function feedBase(url) {
  const u = new URL(url);
  u.search = "";
  return u.href;
}

/**
 * Collect one CAP feed's alerts. Index feeds (RSS, Atom, SACHET) are read one item at a
 * time; a failing item is skipped and counted, never hidden.
 * @param {FetchLike} fetchImpl
 * @param {any} feed  An entry of config capFeeds.
 * @param {{lat: number, lon: number}} point
 * @returns {Promise<{feed: any, alerts: any[], error: string | null}>}
 */
async function collectFeed(fetchImpl, feed, point) {
  try {
    if (feed.format === "nws-geojson") {
      const body = await getJson(fetchImpl, fillUrl(feed.url, point));
      if (!body || !Array.isArray(body.features)) {
        return { feed, alerts: [], connected: false, error: "feed did not return a GeoJSON FeatureCollection" };
      }
      const truncated = body.features.length > MAX_ITEMS_PER_FEED;
      const features = body.features.slice(0, MAX_ITEMS_PER_FEED);
      const alerts = [];
      for (const f of features) {
        const r = fromNwsFeature(f, { feedUrl: feedBase(feed.url) });
        if (r.ok) alerts.push(r.alert);
      }
      return { feed, alerts, connected: true, error: truncated ? `showing first ${MAX_ITEMS_PER_FEED} of ${body.features.length} alerts` : null };
    }
    const accept = "application/rss+xml, application/atom+xml, text/xml, text/html;q=0.9";
    const index = parseCapIndex(await getText(fetchImpl, feed.url, accept), feed.url, { limit: MAX_ITEMS_PER_FEED });
    if (!index.ok) throw new Error(index.errors.join("; "));
    const settled = await mapLimit(index.items, ITEM_CONCURRENCY, async (item) => {
      // "*/*": MeteoAlarm answers 406 to a CAP-only Accept header.
      const r = parseCap(await getText(fetchImpl, item.url, "*/*"), {
        feedUrl: feedBase(feed.url),
        preferredLanguages: feed.languages,
      });
      if (!r.ok) throw new Error(r.errors.join("; "));
      return r.alert;
    });
    const alerts = [];
    let failed = 0;
    for (const s of settled) {
      if (s.status === "fulfilled") alerts.push(s.value);
      else failed += 1;
    }
    const allFailed = settled.length > 0 && failed === settled.length;
    return { feed, alerts, connected: !allFailed, error: failed ? `${failed} of ${settled.length} alert files could not be read` : null };
  } catch (error) {
    return { feed, alerts: [], connected: false, error: /** @type {Error} */ (error).message.slice(0, 200) };
  }
}

/**
 * Run fn over items, at most `limit` at a time. Settles every item, like Promise.allSettled.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<PromiseSettledResult<R>[]>}
 */
async function mapLimit(items, limit, fn) {
  /** @type {PromiseSettledResult<R>[]} */
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: "fulfilled", value: await fn(items[i]) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Build hazard_facts for one cell. Pure apart from fetchImpl, so tests pass a stub.
 *
 * :param input: {cell, fetchImpl, now, demo, drill, scenario, config}. demo adds a labelled
 *   DEMO DATA alert, and only when the caller allows it. drill returns DRILL fixtures only
 *   (?drill=1&scenario=cyclone|flood): no feed is read, so no live alert can join them.
 * :return: The HTTP answer.
 */
export async function buildFacts({ cell, fetchImpl = fetch, now = Date.now(), demo = false, drill = false, scenario = null, config }) {
  if (!isGeohash(cell) || cell.length < 4 || cell.length > 6) {
    return { status: 400, body: { ok: false, reason: "cell must be a geohash of 4 to 6 characters" }, headers: { "Cache-Control": "no-store" } };
  }
  if (drill) {
    if (!DRILL_SCENARIOS.includes(/** @type {string} */ (scenario))) {
      return { status: 400, body: { ok: false, reason: `drill needs scenario=${DRILL_SCENARIOS.join(" or scenario=")}` }, headers: { "Cache-Control": "no-store" } };
    }
    return { status: 200, body: drillFacts({ scenario: /** @type {string} */ (scenario), cell, now }), headers: { "Cache-Control": "no-store" } };
  }
  const point = geohashDecode(cell);
  const routed = routeSources(point, config);
  const collected = await Promise.all(routed.capFeeds.map((feed) => collectFeed(fetchImpl, feed, point)));
  /** @type {any[]} */
  const alerts = [];
  /** @type {{source: string, message: string}[]} */
  const errors = [];
  /** @type {{id: string, authority: string}[]} */
  const feeds = [];
  for (const c of collected) {
    alerts.push(...c.alerts);
    if (c.error) errors.push({ source: c.feed.id, message: c.error });
    // Connected means the feed's index or API answered, even when some of its files failed.
    if (c.connected) feeds.push({ id: c.feed.id, authority: c.feed.authority });
  }
  let flood = null;
  const floodSource = routed.global.find((g) => g.kind === "flood_model");
  if (floodSource) {
    try {
      flood = floodOutlook(await getJson(fetchImpl, fillUrl(floodSource.url, point)));
    } catch (error) {
      errors.push({ source: floodSource.id, message: /** @type {Error} */ (error).message.slice(0, 200) });
    }
  }
  let quakes = [];
  const quakeSource = routed.global.find((g) => g.kind === "earthquakes");
  if (quakeSource) {
    try {
      quakes = nearbyQuakes(await getJson(fetchImpl, fillUrl(quakeSource.url, point)), point, { now });
    } catch (error) {
      errors.push({ source: quakeSource.id, message: /** @type {Error} */ (error).message.slice(0, 200) });
    }
  }
  if (demo) {
    alerts.push(makeDemoAlert({ point, now }));
  }
  const applicable = alertsForPoint(alerts, point, { now, includeDemo: demo });
  const facts = toHazardFacts({
    cell,
    fetchedAt: new Date(now).toISOString(),
    coverage: { status: routed.coverage, note: routed.note, feeds },
    alerts: applicable,
    flood,
    quakes,
    errors,
  });
  return { status: 200, body: facts, headers: errors.length ? CACHE_PARTIAL : CACHE_COMPLETE };
}

/**
 * The Vercel Node function. The demo alert is off unless LANTERN_DEMO_MODE is "1".
 * @param {any} req
 * @param {any} res
 */
export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end();
    return;
  }
  const url = new URL(req.url || "/", "https://desk.invalid");
  const answer = await buildFacts({
    cell: url.searchParams.get("cell") || "",
    fetchImpl: fetch,
    demo: url.searchParams.get("demo") === "1" && process.env.LANTERN_DEMO_MODE === "1",
    drill: url.searchParams.get("drill") === "1",
    scenario: url.searchParams.get("scenario"),
    config: loadConfig(),
  });
  res.statusCode = answer.status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Public read: the hub page calls this desk directly in deterministic mode. No key, no cookies.
  res.setHeader("Access-Control-Allow-Origin", "*");
  for (const [name, value] of Object.entries(answer.headers)) res.setHeader(name, value);
  res.end(JSON.stringify(answer.body));
}

/**
 * The regions config vendored into data/.
 * @returns {any}
 */
export function loadConfig() {
  return JSON.parse(readFileSync(new URL("../data/regions.json", import.meta.url), "utf8"));
}
