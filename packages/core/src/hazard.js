// hazard.js: which alerts apply to a place and time, who issued them, and the model
// outlooks (river discharge, earthquakes). Official alerts are the source of truth;
// model outputs are always labelled as estimates.

import { parseXml, children, childText, child } from "./xml.js";
import { cleanText, safeUrl } from "./sanitize.js";
import { toMs, toIso } from "./freshness.js";
import { pointInRing, pointInCircle, haversineKm, isLatLon } from "./geo.js";
import { severityRank, parseCapPolygon } from "./cap.js";

const URGENCY_RANK = { Immediate: 4, Expected: 3, Future: 2, Past: 1, Unknown: 0 };

/**
 * @import { Alert } from "./cap.js"
 * @import { LatLon } from "./geo.js"
 * @typedef {"active" | "upcoming" | "expired" | "cancelled" | "not_public"} AlertStatus
 */

/**
 * Where an alert stands at a moment. Cancel messages, and Test/System/Draft statuses,
 * are not shown as warnings. Exercise is shown only for demo alerts.
 * @param {Alert} alert
 * @param {number} now  epoch ms
 * @returns {AlertStatus}
 */
export function alertStatus(alert, now) {
  if (alert.msgType === "Cancel") return "cancelled";
  if (alert.msgType === "Ack" || alert.msgType === "Error") return "not_public";
  if (alert.scope && alert.scope !== "Public") return "not_public";
  if (alert.status !== "Actual" && !(alert.demo && alert.status === "Exercise")) return "not_public";
  const info = alert.primary;
  const expires = toMs(info.expires);
  if (expires !== null && expires <= now) return "expired";
  const start = toMs(info.onset) ?? toMs(info.effective) ?? toMs(alert.sent);
  if (start !== null && start > now) return "upcoming";
  return "active";
}

/**
 * Extract referenced alert IDs from CAP references (supports "sender,id,sent" triples or bare IDs).
 * @param {Alert} alert
 * @returns {Array<{sender: string | null, id: string}>}
 */
function parseAlertRefs(alert) {
  const refs = [];
  for (const r of Array.isArray(alert.references) ? alert.references : []) {
    const s = String(r || "").trim();
    if (!s) continue;
    const parts = s.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      refs.push({ sender: parts[0], id: parts[1] });
    } else if (parts.length === 1) {
      refs.push({ sender: alert.sender || null, id: parts[0] });
    }
  }
  return refs;
}

/**
 * Does an alert's area cover a point?
 *   inside: a polygon or circle contains it;
 *   outside: the alert has geometry and none contains it;
 *   region: the alert has no geometry (only names or codes), so it may apply. It is
 *   kept, flagged, because dropping it could hide a real warning.
 * @param {Alert} alert
 * @param {LatLon} point
 * @returns {"inside" | "outside" | "region"}
 */
export function locationMatch(alert, point) {
  let hasGeometry = false;
  for (const info of alert.infos) {
    for (const area of info.areas) {
      for (const ring of area.polygons) { hasGeometry = true; if (pointInRing(point, ring)) return "inside"; }
      for (const circle of area.circles) { hasGeometry = true; if (pointInCircle(point, circle)) return "inside"; }
    }
  }
  return hasGeometry && alert.geometryComplete !== false ? "outside" : "region";
}

/**
 * Alerts that apply to a point now or soon, most serious first.
 * @param {Alert[]} alerts
 * @param {LatLon} point
 * @param {{now: number, includeDemo?: boolean}} options
 */
export function alertsForPoint(alerts, point, options) {
  const usable = alerts.filter((a) => a && !(a.demo && !options.includeDemo));
  // Collect superseded/cancelled references from ALL public Cancel/Update/Alert messages
  // (never from Ack/Error), matching sender so one sender cannot suppress another's alert.
  /** @type {Set<string>} */
  const suppressed = new Set();
  for (const refSource of usable) {
    if (refSource.msgType !== "Cancel" && refSource.msgType !== "Update" && refSource.msgType !== "Alert") continue;
    if (refSource.scope && refSource.scope !== "Public") continue;
    if (refSource.status !== "Actual" && !(refSource.demo && refSource.status === "Exercise")) continue;
    for (const ref of parseAlertRefs(refSource)) {
      const keySender = ref.sender || refSource.sender || "";
      if (keySender === (refSource.sender || "")) suppressed.add(`${keySender}|${ref.id}`);
    }
  }
  const out = [];
  const seen = new Set();
  for (const alert of usable) {
    if (seen.has(alert.id)) continue;
    const status = alertStatus(alert, options.now);
    if (status !== "active" && status !== "upcoming") continue;
    const match = locationMatch(alert, point);
    if (match === "outside") continue;
    if (suppressed.has(`${alert.sender || ""}|${alert.id}`)) continue;
    seen.add(alert.id);
    out.push({ alert, status, locationMatch: match });
  }
  return out.sort((a, b) =>
    severityRank(b.alert.severity) - severityRank(a.alert.severity)
    || (URGENCY_RANK[/** @type {keyof URGENCY_RANK} */ (b.alert.primary.urgency)] ?? 0) - (URGENCY_RANK[/** @type {keyof URGENCY_RANK} */ (a.alert.primary.urgency)] ?? 0)
    || (toMs(b.alert.sent) ?? 0) - (toMs(a.alert.sent) ?? 0)
    || (a.alert.id < b.alert.id ? -1 : a.alert.id > b.alert.id ? 1 : 0));
}

/**
 * @typedef {object} Authority
 * @property {string} oid  Such as "2.49.0.0.840.0".
 * @property {string} name
 * @property {string} countryCode
 * @property {string[]} feeds  Registered CAP feed URLs, normalised.
 * @property {Array<Array<[number, number]>>} polygons
 */

/**
 * Normalise a feed URL for comparison: lower-case host, https, no trailing slash, no hash.
 * @param {string} url
 * @returns {string | null}
 */
export function normaliseFeedUrl(url) {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return `https://${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch { return null; }
}

/**
 * Parse the WMO Register of Alerting Authorities RSS feed.
 * @param {unknown} xml
 * @returns {{ok: true, authorities: Authority[], updated: string | null} | {ok: false, errors: string[]}}
 */
export function parseAlertingRegister(xml) {
  const doc = parseXml(xml, { maxChars: 5_000_000 });
  if (!doc.ok) return { ok: false, errors: [doc.error] };
  const channel = child(doc.root, "channel");
  if (doc.root.name !== "rss" || !channel) return { ok: false, errors: ["not an RSS document"] };
  /** @type {Authority[]} */
  const authorities = [];
  for (const item of children(channel, "item")) {
    const oid = (childText(item, "guid").match(/2\.49\.0\.0\.\d+\.\d+/) || [])[0];
    if (!oid) continue;
    const title = cleanText(childText(item, "title"), { maxLength: 300, multiline: false });
    const feeds = children(item, "capAlertFeed").map((f) => normaliseFeedUrl(f.text)).filter((u) => !!u);
    const polygons = [];
    for (const area of children(item, "area")) for (const p of children(area, "polygon")) {
      const ring = parseCapPolygon(p.text);
      if (ring) polygons.push(ring);
    }
    authorities.push({
      oid,
      name: title.includes(": ") ? title.slice(title.indexOf(": ") + 2) : title,
      countryCode: cleanText(childText(item, "countrycode"), { maxLength: 3, multiline: false }),
      feeds: /** @type {string[]} */ ([...new Set(feeds)]),
      polygons,
    });
  }
  return { ok: true, authorities, updated: toIso(childText(channel, "lastBuildDate")) };
}

/**
 * Extract the issuing authority's WMO OID from an identifier or sender. WMO alert
 * identifiers use 2.49.0.1.<country>.<n>; authorities are 2.49.0.0.<country>.<n>.
 * @param {string} text
 * @returns {string | null}
 */
export function authorityOidOf(text) {
  const m = /(?:^|[^\d.])2\.49\.0\.([01])\.(\d+)\.(\d+)/.exec(text || "");
  return m ? `2.49.0.0.${m[2]}.${m[3]}` : null;
}

/**
 * @typedef {object} Verification
 * @property {"verified" | "unverified"} status
 * @property {"feed-url" | "identifier-oid" | "none"} basis
 * @property {{oid: string, name: string, countryCode: string} | null} authority
 * @property {string} note
 */

/**
 * Check an alert against the WMO register. Verified means: it was fetched from a feed URL
 * the register lists, or its identifier (or sender) carries the WMO OID of a registered
 * authority. The second basis relies on the desk only fetching from its feed allowlist.
 * @param {Alert} alert
 * @param {Authority[]} register
 * @returns {Verification}
 */
export function verifyAuthority(alert, register) {
  const feed = alert.source.feedUrl ? normaliseFeedUrl(alert.source.feedUrl) : null;
  if (feed) {
    const byFeed = register.find((a) => a.feeds.includes(feed));
    if (byFeed) return { status: "verified", basis: "feed-url", authority: pick(byFeed), note: `Fetched from a feed the WMO register lists for ${byFeed.name}.` };
  }
  const oid = authorityOidOf(alert.id) || authorityOidOf(alert.sender);
  if (oid) {
    const byOid = register.find((a) => a.oid === oid);
    if (byOid) return { status: "verified", basis: "identifier-oid", authority: pick(byOid), note: `The alert identifier carries the WMO register id of ${byOid.name}.` };
  }
  if (alert.demo) return { status: "unverified", basis: "none", authority: null, note: "DEMO DATA. Not issued by any authority." };
  return { status: "unverified", basis: "none", authority: null, note: "The source is not in the WMO Register of Alerting Authorities. Treat it with care and check official channels." };
}

/** @param {Authority} a */
const pick = (a) => ({ oid: a.oid, name: a.name, countryCode: a.countryCode });

export const FLOOD_LABEL = "Model estimate (GloFAS via Open-Meteo), not a measurement";

/**
 * @typedef {object} FloodOutlook
 * @property {"ok" | "unknown"} status
 * @property {"normal" | "elevated" | "high" | "unknown"} level
 * @property {string} label
 * @property {string} unit
 * @property {LatLon | null} gridPoint  The model river cell used, which may be some distance away.
 * @property {{date: string, discharge: number | null, median: number | null, max: number | null, ratio: number | null}[]} days
 * @property {{date: string, discharge: number, ratio: number | null} | null} peak
 * @property {string[]} notes
 */

/**
 * Turn an Open-Meteo flood API response into an outlook. The level compares forecast
 * discharge with the model's own median for the day: elevated at 1.5x, high at 3x.
 * Missing data gives "unknown", never "normal".
 * @param {unknown} response
 * @returns {FloodOutlook}
 */
export function floodOutlook(response) {
  const r = /** @type {any} */ (response);
  /** @type {FloodOutlook} */
  const out = { status: "unknown", level: "unknown", label: FLOOD_LABEL, unit: "m³/s", gridPoint: null, days: [], peak: null, notes: [] };
  if (!r || typeof r !== "object" || !r.daily || !Array.isArray(r.daily.time)) { out.notes.push("No river model data was returned for this place."); return out; }
  if (isLatLon({ lat: r.latitude, lon: r.longitude })) out.gridPoint = { lat: r.latitude, lon: r.longitude };
  const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  const d = r.daily;
  out.days = d.time.slice(0, 31).map((/** @type {unknown} */ date, /** @type {number} */ i) => {
    const discharge = num(d.river_discharge?.[i]);
    const median = num(d.river_discharge_median?.[i]);
    return {
      date: cleanText(date, { maxLength: 10, multiline: false }),
      discharge, median, max: num(d.river_discharge_max?.[i]),
      ratio: discharge !== null && median !== null && median > 0 ? Math.round((discharge / median) * 100) / 100 : null,
    };
  });
  const withData = out.days.filter((x) => x.discharge !== null);
  if (!withData.length) { out.notes.push("The river model has no discharge values for this place. There may be no modelled river nearby."); return out; }
  out.status = "ok";
  const peakDay = withData.reduce((a, b) => ((b.discharge ?? 0) > (a.discharge ?? 0) ? b : a));
  out.peak = { date: peakDay.date, discharge: /** @type {number} */ (peakDay.discharge), ratio: peakDay.ratio };
  const ratios = withData.map((x) => x.ratio).filter((x) => x !== null);
  if (!ratios.length) out.notes.push("No baseline (median) was returned, so the level cannot be judged.");
  else {
    const maxRatio = Math.max(.../** @type {number[]} */ (ratios));
    out.level = maxRatio >= 3 ? "high" : maxRatio >= 1.5 ? "elevated" : "normal";
  }
  if (out.peak.discharge < 1) out.notes.push("Very low modelled discharge: the nearest model river cell may be a small stream.");
  out.notes.push("Local flash flooding and drainage flooding are not in this model.");
  return out;
}

/**
 * @typedef {object} Quake
 * @property {string} id
 * @property {number} magnitude
 * @property {string} place
 * @property {string} time
 * @property {number} distanceKm
 * @property {number | null} depthKm
 * @property {boolean} tsunamiFlag
 * @property {string | null} alertLevel  USGS PAGER level, if any.
 * @property {string | null} url
 */

/**
 * Recent earthquakes near a point from a USGS GeoJSON summary feed, newest first.
 * @param {unknown} geojson
 * @param {LatLon} point
 * @param {{now: number, radiusKm?: number, minMagnitude?: number, sinceHours?: number, limit?: number}} options
 * @returns {Quake[]}
 */
export function nearbyQuakes(geojson, point, options) {
  const g = /** @type {any} */ (geojson);
  const radiusKm = options.radiusKm ?? 300;
  const minMagnitude = options.minMagnitude ?? 2.5;
  const since = options.now - (options.sinceHours ?? 24) * 3_600_000;
  if (!g || !Array.isArray(g.features)) return [];
  /** @type {Quake[]} */
  const out = [];
  for (const f of g.features.slice(0, 20000)) {
    const p = f?.properties;
    const c = f?.geometry?.coordinates;
    if (!p || !Array.isArray(c)) continue;
    const where = { lat: Number(c[1]), lon: Number(c[0]) };
    const mag = Number(p.mag);
    const time = Number(p.time);
    if (!isLatLon(where) || !Number.isFinite(mag) || !Number.isFinite(time)) continue;
    if (mag < minMagnitude || time < since || time > options.now + 600_000) continue;
    const distanceKm = haversineKm(point, where);
    if (distanceKm > radiusKm) continue;
    out.push({
      id: cleanText(f.id, { maxLength: 40, multiline: false }),
      magnitude: Math.round(mag * 10) / 10,
      place: cleanText(p.place, { maxLength: 200, multiline: false }),
      time: new Date(time).toISOString(),
      distanceKm: Math.round(distanceKm * 10) / 10,
      depthKm: Number.isFinite(Number(c[2])) ? Math.round(Number(c[2]) * 10) / 10 : null,
      tsunamiFlag: p.tsunami === 1,
      alertLevel: typeof p.alert === "string" ? cleanText(p.alert, { maxLength: 10, multiline: false }) : null,
      url: safeUrl(p.url),
    });
  }
  return out.sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, options.limit ?? 20);
}
