// The desk's feed, offline. A stub fetch serves the recorded feeds from packages/core/test,
// so the real normaliser runs on real CAP, GeoJSON, RSS and SACHET HTML. Run from the
// repository root: node --test "sites/hazard-desk/test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFacts, loadConfig } from "../api/alerts.js";
import { geohashEncode, parseAlertingRegister, readHazardFacts } from "../lib/index.js";

const FIXTURES = new URL("../../../packages/core/test/fixtures/", import.meta.url);
const fixture = (name) => readFileSync(new URL(name, FIXTURES), "utf8");
// The SACHET fixture is valid from 05:40Z to 08:05Z on 18 Dec 2026; the clock sits inside it.
const NOW = Date.parse("2026-12-18T05:45:00Z");
const SACHET_FEED = "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml";
const CHENNAI = geohashEncode(13.0827, 80.2707, 5);
const COLOGNE = geohashEncode(50.9375, 6.9603, 5);
const HOUSTON = geohashEncode(29.7604, -95.3698, 5);

/**
 * A fetch that serves recorded feeds by URL. Routes that are not listed answer 404, and a
 * route set to null fails the connection, as an unreachable host does.
 * @param {Record<string, string | null>} routes  Substring of the URL -> body, or null.
 * @returns {(url: string) => Promise<Response>}
 */
function stub(routes) {
  return async (url) => {
    for (const [needle, body] of Object.entries(routes)) {
      if (!url.includes(needle)) continue;
      if (body === null) throw new TypeError("fetch failed");
      return new Response(body, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
}

const nwsFeature = JSON.parse(fixture("nws-feature.json"));
const nwsCollection = nwsFeature.type === "Feature" ? { type: "FeatureCollection", features: [nwsFeature] } : nwsFeature;

/**
 * The routes for every source, with the recorded bodies.
 * @param {Partial<Record<string, string | null>>} overrides
 */
function allRoutes(overrides = {}) {
  return {
    "api.weather.gov": JSON.stringify(nwsCollection),
    "flood-api.open-meteo.com": fixture("open-meteo-flood-rhine.json"),
    "earthquake.usgs.gov": fixture("usgs-all_day.json"),
    "dwd.de/DWD/warnungen/cap-feed/en/rss.xml": fixture("dwd-index.rss.xml"),
    "dwd.de": fixture("dwd-alert.cap.xml"),
    "meteoalarm.org": null,
    "sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml": fixture("sachet-index.html"),
    "sachet.ndma.gov.in": fixture("sachet-alert.cap.xml"),
    ...overrides,
  };
}

const config = loadConfig();

test("desk: a SACHET area yields hazard_facts, with the feed URL and sender claimed and no coordinates", async () => {
  const answer = await buildFacts({ cell: CHENNAI, fetchImpl: stub(allRoutes()), now: NOW, config });
  assert.equal(answer.status, 200);
  const facts = /** @type {any} */ (answer.body);
  const sachet = facts.alerts.find((a) => a.feedUrl === SACHET_FEED);
  assert.ok(sachet, "the SACHET alert is in the facts with its feed URL");
  assert.ok(sachet.sender, "the sender is claimed for the hub to check");
  assert.equal(Object.hasOwn(sachet, "verified"), false, "no verdict is sent");
  assert.ok(facts.coverage.feeds.some((f) => f.id === "in-sachet"));
  for (const a of facts.alerts) {
    assert.ok(a.feedUrl === null || !/[?&](lat|lon)=/.test(a.feedUrl), "no coordinates in any feed URL");
  }
  assert.equal(answer.headers["CDN-Cache-Control"], "public, s-maxage=300, stale-while-revalidate=600");
});

test("desk: the hub's own register check verifies the desk's SACHET alert under the register's name", async () => {
  const answer = await buildFacts({ cell: CHENNAI, fetchImpl: stub(allRoutes()), now: NOW, config });
  const reg = parseAlertingRegister(readFileSync(new URL("../data/wmo-register.rss.xml", import.meta.url), "utf8"));
  if (!reg.ok) throw new Error("register");
  const read = readHazardFacts(JSON.parse(JSON.stringify(answer.body)), { register: reg.authorities });
  if (!read.ok) throw new Error("facts");
  const sachet = read.facts.alerts.find((a) => a.id && a.verificationBasis === "feed-url");
  assert.ok(sachet, "the SACHET alert is verified by its feed URL");
  assert.equal(sachet.verified, true);
  assert.equal(sachet.authority.oid, "2.49.0.0.356.1");
  assert.match(sachet.authority.name, /National Disaster Management Authority of India/);
});

test("desk: a failing source is reported, the rest still answers, and the cache is short", async () => {
  const answer = await buildFacts({ cell: COLOGNE, fetchImpl: stub(allRoutes()), now: NOW, config });
  assert.equal(answer.status, 200);
  const facts = /** @type {any} */ (answer.body);
  assert.ok(facts.errors.some((e) => e.source === "eu-meteoalarm-germany"), "the failing MeteoAlarm feed is named");
  assert.ok(facts.coverage.feeds.some((f) => f.id === "de-dwd-en"), "the DWD feed still counts");
  assert.equal(answer.headers["CDN-Cache-Control"], "public, s-maxage=60");
});

test("desk: a US area gets NWS alerts, the flood model and the earthquake summary", async () => {
  const answer = await buildFacts({ cell: HOUSTON, fetchImpl: stub(allRoutes()), now: NOW, config });
  const facts = /** @type {any} */ (answer.body);
  assert.equal(facts.coverage.status, "cap");
  assert.ok(facts.coverage.feeds.some((f) => f.id === "us-nws"));
  assert.equal(facts.flood.label, "Model estimate (GloFAS via Open-Meteo), not a measurement");
  assert.ok(Array.isArray(facts.quakes));
  for (const a of facts.alerts) {
    if (a.feedUrl) assert.equal(a.feedUrl, "https://api.weather.gov/alerts/active", "the NWS feed URL has its query removed");
  }
});

test("desk: a bad cell is refused before any fetch", async () => {
  let calls = 0;
  const answer = await buildFacts({ cell: "gc;drop", fetchImpl: async () => { calls += 1; return new Response("", { status: 200 }); }, now: NOW, config });
  assert.equal(answer.status, 400);
  assert.equal(calls, 0);
});

test("desk: every source down still answers with the failures named, never an invented 'no alerts'", async () => {
  const down = Object.fromEntries(Object.keys(allRoutes()).map((k) => [k, null]));
  const answer = await buildFacts({ cell: CHENNAI, fetchImpl: stub(down), now: NOW, config });
  assert.equal(answer.status, 200);
  const facts = /** @type {any} */ (answer.body);
  // Coverage says which CAP feeds cover the area; the failures are named in errors, and no
  // feed counts as connected.
  assert.equal(facts.coverage.status, "cap");
  assert.deepEqual(facts.coverage.feeds, []);
  assert.ok(facts.errors.length >= 1);
  assert.deepEqual(facts.alerts, []);
});

test("desk: the demo alert appears only when asked, and is labelled DEMO DATA", async () => {
  const off = /** @type {any} */ ((await buildFacts({ cell: CHENNAI, fetchImpl: stub(allRoutes()), now: NOW, config })).body);
  assert.equal(off.alerts.some((a) => a.demo), false);
  const on = /** @type {any} */ ((await buildFacts({ cell: CHENNAI, fetchImpl: stub(allRoutes()), now: NOW, config, demo: true })).body);
  const demo = on.alerts.find((a) => a.demo);
  assert.ok(demo, "a demo alert is present");
  assert.match(demo.event, /^DEMO DATA: /);
});

test("desk: NWS non-FeatureCollection body and 100%-failed RSS index are not marked connected", async () => {
  const nwsBad = await buildFacts({ cell: HOUSTON, fetchImpl: stub(allRoutes({ "api.weather.gov": JSON.stringify({ status: 429, title: "Rate limited" }) })), now: NOW, config });
  const nwsFacts = /** @type {any} */ (nwsBad.body);
  assert.equal(nwsFacts.coverage.feeds.length, 0);
  assert.ok(nwsFacts.errors.some((e) => /FeatureCollection/i.test(e.message)));

  const dwdFail = await buildFacts({ cell: COLOGNE, fetchImpl: stub(allRoutes({ "dwd.de": null })), now: NOW, config });
  const dwdFacts = /** @type {any} */ (dwdFail.body);
  assert.equal(dwdFacts.coverage.feeds.length, 0);
  assert.ok(dwdFacts.errors.length >= 1);
});
