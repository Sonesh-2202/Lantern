// cap.js, hazard.js, regions.js and demo.js, against real feed captures (2026-12-18)
// and synthetic fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCap, fromNwsFeature, parseCapIndex, parseCapPolygon, parseCapCircle,
  alertStatus, alertsForPoint, locationMatch, parseAlertingRegister, verifyAuthority, authorityOidOf, normaliseFeedUrl,
  floodOutlook, nearbyQuakes, FLOOD_LABEL,
  validateRegions, routeSources, fillUrl, makeDemoAlert,
} from "../src/index.js";
import { fixture, fixtureJson, regionsConfig, HOUSTON, CHENNAI, COLOGNE } from "./helpers.mjs";

const T = (/** @type {string} */ s) => Date.parse(s);

/** @param {string} name @param {object} [opts] */
function cap(name, opts) {
  const r = parseCap(fixture(name), opts);
  assert.equal(r.ok, true, name);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.alert;
}

const register = (() => {
  const r = parseAlertingRegister(fixture("wmo-register.rss.xml"));
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.authorities;
})();

test("cap: real NWS CAP XML (no polygon) normalises", () => {
  const a = cap("nws-alert.cap.xml");
  assert.match(a.id, /^urn:oid:2\.49\.0\.1\.840\.0\./);
  assert.equal(a.primary.event, "High Surf Advisory");
  assert.equal(a.status, "Actual");
  assert.equal(a.severity, "Minor");
  assert.equal(locationMatch(a, HOUSTON), "region", "no polygon: kept as region, never dropped");
});

test("cap: real DWD CAP with hundreds of areas, kept whole", () => {
  const a = cap("dwd-alert.cap.xml");
  assert.match(a.id, /^2\.49\.0\.0\.276\.0\.DWD/);
  assert.equal(a.primary.event, "fog");
  assert.equal(a.primary.urgency, "Immediate");
  assert.ok(a.primary.areas.length > 600, String(a.primary.areas.length));
  assert.equal(a.geometryComplete, true);
  assert.equal(a.sent, "2026-12-18T04:59:00.000Z");
  assert.match(a.primary.instruction, /Adapt your driving behaviour/);
});

test("cap: real SACHET CAP (cap: prefix, two languages, free-text sender)", () => {
  const a = cap("sachet-alert.cap.xml", { preferredLanguages: ["hi", "en"] });
  assert.equal(a.sender, "Uttarakhand-SDMA");
  assert.equal(a.infos.length, 2);
  assert.equal(a.primary.language, "HI", "preferred language chosen for the summary");
  assert.equal(cap("sachet-alert.cap.xml").primary.language, "en-IN");
  assert.equal(a.primary.event, "Cold Day condition with Dense Fog");
  assert.equal(a.severity, "Severe");
  assert.equal(a.msgType, "Update");
  assert.equal(a.primary.expires, "2026-12-18T08:05:00.000Z");
  assert.equal(locationMatch(a, CHENNAI), "region", "geocodes only");
});

test("cap: synthetic alert with polygon, circle and two languages", () => {
  const a = cap("synthetic-houston.cap.xml");
  assert.equal(a.primary.language, "en-US");
  assert.equal(a.primary.description, "Heavy rain is causing flash flooding of creeks & low-lying roads.");
  assert.equal(locationMatch(a, HOUSTON), "inside");
  assert.equal(locationMatch(a, { lat: 29.52, lon: -94.92 }), "inside", "in the circle");
  assert.equal(locationMatch(a, CHENNAI), "outside");
});

test("cap: malformed input never throws", () => {
  const bad = [
    "", "not xml", "<html><body>Hi</body></html>", "<alert></alert>",
    "<alert><identifier>x</identifier></alert>",
    "<alert><identifier>x</identifier><info><event>e</event></info>",
    "<!DOCTYPE alert><alert/>", 12, null, "<alert>" + "<info>".repeat(80),
  ];
  for (const b of bad) {
    const r = parseCap(b);
    assert.equal(r.ok, false, String(b).slice(0, 40));
  }
  const odd = parseCap("<alert><identifier>x</identifier><sent>yesterday</sent><info><severity>CATASTROPHIC</severity><area><polygon>1,2 3</polygon><circle>bad</circle></area></info></alert>");
  assert.equal(odd.ok, true);
  if (odd.ok) {
    assert.equal(odd.alert.severity, "Unknown");
    assert.equal(odd.alert.sent, null);
    assert.equal(odd.alert.geometryComplete, false);
    assert.equal(locationMatch(odd.alert, HOUSTON), "region", "incomplete geometry is never reported as outside");
    assert.ok(odd.warnings.length >= 3);
  }
  assert.equal(parseCapPolygon("1,2 3,4"), null);
  assert.equal(parseCapPolygon("91,0 1,1 2,2 0,0"), null);
  assert.deepEqual(parseCapCircle("29.5,-94.9 10"), { center: { lat: 29.5, lon: -94.9 }, radiusKm: 10 });
});

test("cap: NWS GeoJSON features, with and without geometry", () => {
  const real = fromNwsFeature(fixtureJson("nws-feature.json"));
  assert.equal(real.ok, true);
  if (real.ok) {
    assert.equal(real.alert.primary.senderName, "NWS Eureka CA");
    assert.equal(real.alert.primary.expires, "2026-12-18T08:00:00.000Z", "uses 'ends' (event end), not message expiry");
    assert.equal(locationMatch(real.alert, HOUSTON), "region");
  }
  const poly = fromNwsFeature(fixtureJson("nws-polygon-feature.json"), { feedUrl: "https://api.weather.gov/alerts/active?point=29.76,-95.37" });
  assert.equal(poly.ok, true);
  if (poly.ok) {
    assert.equal(locationMatch(poly.alert, HOUSTON), "inside", "GeoJSON [lon, lat] read correctly");
    assert.equal(locationMatch(poly.alert, { lat: 30.5, lon: -95.37 }), "outside");
  }
  assert.equal(fromNwsFeature({}).ok, false);
});

test("cap: index feeds (DWD RSS, SACHET HTML page, Atom)", () => {
  const dwd = parseCapIndex(fixture("dwd-index.rss.xml"), "https://www.dwd.de/DWD/warnungen/cap-feed/en/rss.xml");
  assert.equal(dwd.ok && dwd.format, "rss");
  if (dwd.ok) assert.ok(dwd.items.length >= 1 && dwd.items.every((i) => i.url.startsWith("https://www.dwd.de/")));
  const sachet = parseCapIndex(fixture("sachet-index.html"), "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml");
  assert.equal(sachet.ok && sachet.format, "html-links");
  if (sachet.ok) assert.ok(sachet.items.length >= 1 && sachet.items.every((i) => /FetchXMLFile\?identifier=\d+$/.test(i.url)), "only alert links, not the page's own link");
  const atom = parseCapIndex('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>W</title><updated>2026-12-18T05:00:00Z</updated><link rel="alternate" href="https://x.example/page"/><link type="application/cap+xml" href="https://x.example/a.cap"/></entry><entry><link href="http://insecure.example/b"/></entry></feed>', "https://x.example/");
  assert.equal(atom.ok && atom.format, "atom");
  if (atom.ok) assert.deepEqual(atom.items.map((i) => i.url), ["https://x.example/a.cap"], "prefers the CAP link, drops http");
  assert.equal(parseCapIndex("<other/>", "https://x.example/").ok, false);
});

test("hazard: status windows, cancel and test messages", () => {
  const a = cap("synthetic-houston.cap.xml");
  assert.equal(alertStatus(a, T("2026-12-18T16:00:00Z")), "active");
  assert.equal(alertStatus(a, T("2026-12-18T14:00:00Z")), "upcoming");
  assert.equal(alertStatus(a, T("2026-12-18T22:00:00Z")), "expired");
  assert.equal(alertStatus({ ...a, msgType: "Cancel" }, T("2026-12-18T16:00:00Z")), "cancelled");
  assert.equal(alertStatus({ ...a, status: "Test" }, T("2026-12-18T16:00:00Z")), "not_public");
  assert.equal(alertStatus({ ...a, status: "Exercise" }, T("2026-12-18T16:00:00Z")), "not_public", "exercises only count when they are demo alerts");
});

test("hazard: alertsForPoint sorts by severity and drops superseded alerts", () => {
  const now = T("2026-12-18T16:00:00Z");
  const severe = cap("synthetic-houston.cap.xml");
  const minor = { ...severe, id: "minor-1", severity: "Minor", primary: { ...severe.primary, severity: "Minor" } };
  const old = { ...severe, id: "old-1" };
  const update = { ...severe, id: "update-1", references: ["w-nws.webmaster@noaa.gov,old-1,2026-12-18T08:00:00-06:00"] };
  const far = { ...severe, id: "far-1", infos: [{ ...severe.primary, areas: [{ description: "", polygons: [[[0, 0], [0, 1], [1, 1], [0, 0]]], circles: [], geocodes: [] }]}] };
  const list = alertsForPoint([minor, old, update, far, severe, severe], HOUSTON, { now });
  // Equal severity, urgency and sent time: ties break by id, so the order is stable.
  assert.deepEqual(list.map((x) => x.alert.id), ["update-1", severe.id, "minor-1"]);
  assert.equal(list.some((x) => x.alert.id === "old-1"), false, "superseded by update-1");
  assert.equal(list.some((x) => x.alert.id === "far-1"), false, "outside its polygon");
});

test("hazard: WMO register parse and authority verification", () => {
  assert.equal(register.length, 6);
  const nws = register.find((a) => a.oid === "2.49.0.0.840.0");
  assert.ok(nws && /National Weather Service/.test(nws.name) && nws.countryCode === "USA");
  assert.ok(nws?.feeds.includes("https://alerts.weather.gov/cap/us.php?x=0"));
  // NWS via api.weather.gov: the registered feed URL is dead, so verification uses the OID.
  const fromApi = cap("nws-alert.cap.xml", { feedUrl: "https://api.weather.gov/alerts/active?point=29.76,-95.37" });
  const v1 = verifyAuthority(fromApi, register);
  assert.deepEqual([v1.status, v1.basis, v1.authority?.oid], ["verified", "identifier-oid", "2.49.0.0.840.0"]);
  // DWD: both the feed URL and the OID match; the feed URL wins.
  const dwd = cap("dwd-alert.cap.xml", { feedUrl: "https://www.dwd.de/DWD/warnungen/cap-feed/en/rss.xml" });
  assert.deepEqual([verifyAuthority(dwd, register).status, verifyAuthority(dwd, register).basis], ["verified", "feed-url"]);
  // SACHET: free-text sender, no OID; verified only because it came from the registered feed.
  const sachetFeed = cap("sachet-alert.cap.xml", { feedUrl: "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml" });
  const v3 = verifyAuthority(sachetFeed, register);
  assert.deepEqual([v3.status, v3.basis, v3.authority?.oid], ["verified", "feed-url", "2.49.0.0.356.1"]);
  const sachetElsewhere = cap("sachet-alert.cap.xml", { feedUrl: "https://mirror.example/sachet.xml" });
  assert.equal(verifyAuthority(sachetElsewhere, register).status, "unverified");
  const demo = makeDemoAlert({ point: HOUSTON, now: T("2026-12-18T16:00:00Z") });
  assert.match(verifyAuthority(demo, register).note, /DEMO DATA/);
  assert.equal(authorityOidOf("urn:oid:2.49.0.1.276.0.x"), "2.49.0.0.276.0");
  assert.equal(authorityOidOf("12.49.0.1.276.0"), null);
  assert.equal(normaliseFeedUrl("http://WWW.DWD.de/a/b/"), "https://www.dwd.de/a/b");
});

test("hazard: flood outlook from real Open-Meteo responses", () => {
  const rhine = floodOutlook(fixtureJson("open-meteo-flood-rhine.json"));
  assert.equal(rhine.status, "ok");
  assert.equal(rhine.label, FLOOD_LABEL);
  assert.equal(rhine.level, "elevated", "0.88 vs median 0.53 on 20 Dec is 1.66x");
  assert.deepEqual(rhine.peak, { date: "2026-12-20", discharge: 0.88, ratio: 1.66 });
  assert.ok(rhine.notes.some((n) => /small stream/.test(n)), "the model cell near Cologne centre is a stream, not the Rhine");
  const chennai = floodOutlook(fixtureJson("open-meteo-flood-null.json"));
  assert.equal(chennai.status, "unknown");
  assert.equal(chennai.level, "unknown", "missing data is unknown, never normal");
  assert.equal(floodOutlook(null).status, "unknown");
  const high = floodOutlook({ latitude: 1, longitude: 1, daily: { time: ["d1", "d2"], river_discharge: [100, 900], river_discharge_median: [100, 100] } });
  assert.equal(high.level, "high");
  const noBase = floodOutlook({ daily: { time: ["d1"], river_discharge: [50] } });
  assert.equal(noBase.level, "unknown");
});

test("hazard: nearby earthquakes from the real USGS feed", () => {
  const anchorage = { lat: 61.2181, lon: -149.9003 };
  const usgs = fixtureJson("usgs-all_day.json");
  const latest = Math.max(...usgs.features.map((/** @type {any} */ f) => f.properties.time));
  const quakes = nearbyQuakes(usgs, anchorage, { now: latest + 60_000 });
  assert.deepEqual(quakes.map((q) => q.id), ["aka2026yyvcza"], "only M2.5+ within 300 km");
  assert.equal(quakes[0].magnitude, 2.5);
  assert.ok(quakes[0].distanceKm > 150 && quakes[0].distanceKm < 300, String(quakes[0].distanceKm));
  // M1.9 Glacier View is within 300 km; M1.8 Minto (near Fairbanks) is not.
  assert.deepEqual(nearbyQuakes(usgs, anchorage, { now: latest + 60_000, minMagnitude: 1 }).map((q) => q.id), ["aka2026yyvcza", "aka2026yyussz"]);
  assert.equal(nearbyQuakes(usgs, anchorage, { now: latest + 48 * 3_600_000 }).length, 0, "older than 24 h");
  assert.deepEqual(nearbyQuakes({ features: "x" }, anchorage, { now: 0 }), []);
});

test("regions: config is valid and routes any point on Earth", () => {
  const config = regionsConfig();
  assert.deepEqual(validateRegions(config), []);
  const ids = (/** @type {any} */ p) => routeSources(p, config).capFeeds.map((f) => f.id);
  assert.deepEqual(ids(HOUSTON), ["us-nws"]);
  assert.deepEqual(ids(COLOGNE), ["de-dwd-en", "de-dwd-de", "eu-meteoalarm-germany"]);
  assert.deepEqual(ids(CHENNAI), ["in-sachet"]);
  assert.deepEqual(ids({ lat: 61.2181, lon: -149.9003 }), ["us-nws"], "Alaska");
  assert.deepEqual(ids({ lat: 21.3069, lon: -157.8583 }), ["us-nws"], "Hawaii");
  const nairobi = routeSources({ lat: -1.2921, lon: 36.8219 }, config);
  assert.equal(nairobi.coverage, "none");
  assert.match(nairobi.note || "", /cannot confirm whether official warnings are in force/);
  assert.equal(nairobi.global.length, 3, "global sources always run");
  assert.equal(routeSources(HOUSTON, config).preset?.id, "houston");
  assert.equal(nairobi.preset, null);
  assert.equal(fillUrl("https://x/?lat={lat}&lon={lon}", { lat: 13.08271, lon: 80.27073 }), "https://x/?lat=13.083&lon=80.271");
  assert.ok(validateRegions({ ...config, capFeeds: [{ ...config.capFeeds[0], url: "http://plain.example" }] }).length > 0);
  assert.throws(() => routeSources({ lat: 100, lon: 0 }, config));
});

test("demo: labelled alert, hidden unless demo mode is on", () => {
  const now = T("2026-12-18T16:00:00Z");
  const demo = makeDemoAlert({ point: CHENNAI, now });
  assert.match(demo.primary.event, /^DEMO DATA: /);
  assert.match(demo.primary.headline, /DEMO DATA, not a real warning/);
  assert.equal(demo.status, "Exercise");
  assert.deepEqual(alertsForPoint([demo], CHENNAI, { now }), []);
  const shown = alertsForPoint([demo], CHENNAI, { now, includeDemo: true });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].locationMatch, "inside");
  assert.deepEqual(makeDemoAlert({ point: CHENNAI, now }), demo, "deterministic");
});
