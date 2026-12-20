// cap.js: CAP 1.1/1.2 alerts and their index feeds, normalised into one shape.
//
// Sources: CAP XML (any namespace prefix), api.weather.gov GeoJSON features, and index
// feeds (RSS 2.0, Atom, and SACHET's HTML page of links). Nothing here throws on bad
// input; parse functions return {ok: false, errors}. All free text is cleaned with
// sanitize.cleanText and stays data.

import { parseXml, child, children, childText } from "./xml.js";
import { cleanText, safeUrl } from "./sanitize.js";
import { toIso } from "./freshness.js";

export const SEVERITIES = Object.freeze(["Extreme", "Severe", "Moderate", "Minor", "Unknown"]);
export const URGENCIES = Object.freeze(["Immediate", "Expected", "Future", "Past", "Unknown"]);
export const CERTAINTIES = Object.freeze(["Observed", "Likely", "Possible", "Unlikely", "Unknown"]);
export const STATUSES = Object.freeze(["Actual", "Exercise", "System", "Test", "Draft"]);
export const MSG_TYPES = Object.freeze(["Alert", "Update", "Cancel", "Ack", "Error"]);
const SEVERITY_RANK = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1, Unknown: 0 };

const LIMITS = { event: 160, headline: 400, description: 4000, instruction: 2000, areaDesc: 600, name: 200, id: 300 };
const MAX_INFOS = 12;
const MAX_AREAS = 2000;
const MAX_POINTS = 20000;

/**
 * @import { LatLon } from "./geo.js"
 * @typedef {{description: string, polygons: Array<Array<[number, number]>>, circles: {center: LatLon, radiusKm: number}[], geocodes: {valueName: string, value: string}[]}} CapArea
 * @typedef {object} CapInfo
 * @property {string} language
 * @property {string[]} category
 * @property {string} event
 * @property {string} urgency
 * @property {string} severity
 * @property {string} certainty
 * @property {string | null} effective
 * @property {string | null} onset
 * @property {string | null} expires
 * @property {string} senderName
 * @property {string} headline
 * @property {string} description
 * @property {string} instruction
 * @property {string | null} web
 * @property {CapArea[]} areas
 * @typedef {object} Alert
 * @property {string} id
 * @property {string} sender
 * @property {string | null} sent
 * @property {string} status
 * @property {string} msgType
 * @property {string} scope
 * @property {string[]} references
 * @property {CapInfo[]} infos
 * @property {CapInfo} primary  The info block used for summaries.
 * @property {string} severity  Highest severity across info blocks.
 * @property {{format: string, feedUrl: string | null}} source
 * @property {boolean} demo
 * @property {boolean} geometryComplete  False when any area was skipped or cut off. Then a
 *   point outside every parsed area is never reported as "outside" (see hazard.locationMatch).
 */

/**
 * @param {string} v
 * @param {readonly string[]} allowed
 */
function canon(v, allowed) {
  const s = v.trim().toLowerCase();
  return allowed.find((a) => a.toLowerCase() === s) || "Unknown";
}

/**
 * Parse a CAP polygon string: whitespace-separated "lat,lon" pairs.
 * The ring is closed if the source left it open. Returns null if malformed.
 * @param {string} text
 * @returns {Array<[number, number]> | null}
 */
export function parseCapPolygon(text) {
  const pairs = text.trim().split(/\s+/);
  if (pairs.length < 3 || pairs.length > MAX_POINTS) return null;
  /** @type {Array<[number, number]>} */
  const ring = [];
  for (const pair of pairs) {
    const [a, b, extra] = pair.split(",");
    if (!a || !b || a.trim() === "" || b.trim() === "") return null;
    const lat = Number(a);
    const lon = Number(b);
    if (extra !== undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    ring.push([lat, lon]);
  }
  const [f, l] = [ring[0], ring[ring.length - 1]];
  if (f[0] !== l[0] || f[1] !== l[1]) ring.push([f[0], f[1]]);
  return ring.length >= 4 ? ring : null;
}

/**
 * Parse a CAP circle string: "lat,lon radiusKm". Returns null if malformed.
 * @param {string} text
 * @returns {{center: LatLon, radiusKm: number} | null}
 */
export function parseCapCircle(text) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  const radiusKm = Number(m[3]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || radiusKm > 5000) return null;
  return { center: { lat, lon }, radiusKm };
}

/**
 * Pick the info block for summaries: highest severity, then the first preferred
 * language, then document order.
 * @param {CapInfo[]} infos
 * @param {string[]} preferred
 */
function pickPrimary(infos, preferred) {
  const lang = (/** @type {string} */ l) => l.toLowerCase().split("-")[0];
  const prefs = preferred.map(lang);
  const rank = (/** @type {CapInfo} */ i) => {
    const p = prefs.indexOf(lang(i.language));
    return [SEVERITY_RANK[/** @type {keyof SEVERITY_RANK} */ (i.severity)] ?? 0, p < 0 ? -99 : -p];
  };
  let best = infos[0];
  for (const info of infos.slice(1)) {
    const [s1, p1] = rank(info);
    const [s0, p0] = rank(best);
    if (s1 > s0 || (s1 === s0 && p1 > p0)) best = info;
  }
  return best;
}

/**
 * @param {Partial<CapInfo>} i
 * @returns {CapInfo}
 */
function makeInfo(i) {
  return {
    language: cleanText(i.language || "en-US", { maxLength: 20, multiline: false }) || "en-US",
    category: (i.category || []).map((c) => cleanText(c, { maxLength: 20, multiline: false })).filter(Boolean),
    event: cleanText(i.event, { maxLength: LIMITS.event, multiline: false }),
    urgency: canon(i.urgency || "", URGENCIES),
    severity: canon(i.severity || "", SEVERITIES),
    certainty: canon(i.certainty || "", CERTAINTIES),
    effective: i.effective ?? null,
    onset: i.onset ?? null,
    expires: i.expires ?? null,
    senderName: cleanText(i.senderName, { maxLength: LIMITS.name, multiline: false }),
    headline: cleanText(i.headline, { maxLength: LIMITS.headline, multiline: false }),
    description: cleanText(i.description, { maxLength: LIMITS.description }),
    instruction: cleanText(i.instruction, { maxLength: LIMITS.instruction }),
    web: i.web ? safeUrl(i.web) : null,
    areas: i.areas || [],
  };
}

/**
 * Parse one CAP XML alert.
 * @param {unknown} xml
 * @param {{feedUrl?: string | null, preferredLanguages?: string[]}} [options]
 * @returns {{ok: true, alert: Alert, warnings: string[]} | {ok: false, errors: string[]}}
 */
export function parseCap(xml, options = {}) {
  const doc = parseXml(xml, { maxChars: 2_000_000 });
  if (!doc.ok) return { ok: false, errors: [`not well-formed XML: ${doc.error}`] };
  const root = doc.root;
  if (root.name !== "alert") return { ok: false, errors: [`root element is <${root.qname}>, not a CAP <alert>`] };
  /** @type {string[]} */
  const warnings = [];
  const id = cleanText(childText(root, "identifier"), { maxLength: LIMITS.id, multiline: false });
  const sender = cleanText(childText(root, "sender"), { maxLength: LIMITS.name, multiline: false });
  if (!id) return { ok: false, errors: ["missing <identifier>"] };
  if (!sender) warnings.push("missing <sender>");
  const sentRaw = childText(root, "sent");
  const sent = toIso(sentRaw);
  if (!sent) warnings.push(`unreadable <sent>: ${cleanText(sentRaw, { maxLength: 40 })}`);

  const infoNodes = children(root, "info").slice(0, MAX_INFOS);
  if (!infoNodes.length) return { ok: false, errors: ["no <info> block"] };
  /** @type {CapInfo[]} */
  const infos = [];
  let geometryComplete = children(root, "info").length <= MAX_INFOS;
  for (const node of infoNodes) {
    /** @type {CapArea[]} */
    const areas = [];
    const areaNodes = children(node, "area");
    if (areaNodes.length > MAX_AREAS) { geometryComplete = false; warnings.push(`only the first ${MAX_AREAS} areas were read`); }
    for (const a of areaNodes.slice(0, MAX_AREAS)) {
      const polygons = [];
      for (const p of children(a, "polygon")) {
        const ring = parseCapPolygon(p.text);
        if (ring) polygons.push(ring); else { geometryComplete = false; warnings.push("skipped a malformed polygon"); }
      }
      const circles = [];
      for (const c of children(a, "circle")) {
        const circle = parseCapCircle(c.text);
        if (circle) circles.push(circle); else { geometryComplete = false; warnings.push("skipped a malformed circle"); }
      }
      const geocodes = children(a, "geocode").slice(0, 100).map((g) => ({
        valueName: cleanText(childText(g, "valueName"), { maxLength: 60, multiline: false }),
        value: cleanText(childText(g, "value"), { maxLength: 60, multiline: false }),
      }));
      areas.push({ description: cleanText(childText(a, "areaDesc"), { maxLength: LIMITS.areaDesc }), polygons, circles, geocodes });
    }
    /** @param {string} name */
    const time = (name) => {
      const raw = childText(node, name);
      if (!raw) return null;
      const iso = toIso(raw);
      if (!iso) warnings.push(`unreadable <${name}>`);
      return iso;
    };
    infos.push(makeInfo({
      language: childText(node, "language"),
      category: children(node, "category").map((c) => c.text),
      event: childText(node, "event"),
      urgency: childText(node, "urgency"),
      severity: childText(node, "severity"),
      certainty: childText(node, "certainty"),
      effective: time("effective"),
      onset: time("onset"),
      expires: time("expires"),
      senderName: childText(node, "senderName"),
      headline: childText(node, "headline"),
      description: childText(node, "description"),
      instruction: childText(node, "instruction"),
      web: childText(node, "web") || null,
      areas,
    }));
  }
  const primary = pickPrimary(infos, options.preferredLanguages || ["en"]);
  const severity = infos.reduce((best, i) => (SEVERITY_RANK[/** @type {keyof SEVERITY_RANK} */ (i.severity)] > SEVERITY_RANK[/** @type {keyof SEVERITY_RANK} */ (best)] ? i.severity : best), "Unknown");
  const references = childText(root, "references").split(/\s+/).filter(Boolean).slice(0, 50).map((r) => cleanText(r, { maxLength: LIMITS.id, multiline: false }));
  return {
    ok: true,
    warnings,
    alert: {
      id, sender, sent,
      status: canon(childText(root, "status"), STATUSES),
      msgType: canon(childText(root, "msgType"), MSG_TYPES),
      scope: cleanText(childText(root, "scope"), { maxLength: 20, multiline: false }),
      references,
      infos,
      primary,
      severity,
      source: { format: "cap-xml", feedUrl: options.feedUrl ? safeUrl(options.feedUrl) : null },
      demo: false,
      geometryComplete,
    },
  };
}

/**
 * Normalise one api.weather.gov alert feature (GeoJSON). GeoJSON coordinates are
 * [lon, lat]; CAP rings are [lat, lon].
 * @param {unknown} feature
 * @param {{feedUrl?: string | null}} [options]
 * @returns {{ok: true, alert: Alert, warnings: string[]} | {ok: false, errors: string[]}}
 */
export function fromNwsFeature(feature, options = {}) {
  const f = /** @type {any} */ (feature);
  const p = f && typeof f === "object" ? f.properties : null;
  if (!p || typeof p !== "object") return { ok: false, errors: ["not a GeoJSON feature with properties"] };
  /** @type {string[]} */
  const warnings = [];
  const id = cleanText(p.identifier || p.id || f.id, { maxLength: LIMITS.id, multiline: false });
  if (!id) return { ok: false, errors: ["missing id"] };
  const polygons = [];
  const geom = f.geometry;
  const skippedBefore = warnings.length;
  if (geom && (geom.type === "Polygon" || geom.type === "MultiPolygon")) {
    if (!Array.isArray(geom.coordinates)) {
      warnings.push("skipped malformed coordinates");
    } else {
      const rings = geom.type === "Polygon" ? [geom.coordinates[0]] : geom.coordinates.map((/** @type {any} */ poly) => Array.isArray(poly) ? poly[0] : null);
      if (rings.length > MAX_AREAS) warnings.push(`truncated geometry beyond ${MAX_AREAS} areas`);
      for (const ring of rings.slice(0, MAX_AREAS)) {
        if (!Array.isArray(ring) || ring.length < 4 || ring.length > MAX_POINTS) { warnings.push("skipped a malformed polygon"); continue; }
        const okCoords = ring.every((/** @type {any} */ c) => Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number" && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180);
        if (okCoords) polygons.push(/** @type {Array<[number, number]>} */ (ring.map((/** @type {any} */ c) => [c[1], c[0]])));
        else warnings.push("skipped a malformed polygon");
      }
    }
  }
  const geocodes = [];
  for (const [valueName, values] of Object.entries(p.geocode || {})) {
    if (Array.isArray(values)) for (const v of values.slice(0, 100)) geocodes.push({ valueName: cleanText(valueName, { maxLength: 60, multiline: false }), value: cleanText(v, { maxLength: 60, multiline: false }) });
  }
  const info = makeInfo({
    language: "en-US",
    category: p.category ? [p.category] : [],
    event: p.event,
    urgency: String(p.urgency || ""),
    severity: String(p.severity || ""),
    certainty: String(p.certainty || ""),
    effective: toIso(p.effective),
    onset: toIso(p.onset),
    expires: toIso(p.ends) || toIso(p.expires),
    senderName: p.senderName,
    headline: p.headline,
    description: p.description,
    instruction: p.instruction,
    web: typeof p["@id"] === "string" ? p["@id"] : null,
    areas: [{ description: cleanText(p.areaDesc, { maxLength: LIMITS.areaDesc }), polygons, circles: [], geocodes }],
  });
  return {
    ok: true,
    warnings,
    alert: {
      id,
      sender: cleanText(p.sender, { maxLength: LIMITS.name, multiline: false }),
      sent: toIso(p.sent),
      status: canon(String(p.status || ""), STATUSES),
      msgType: canon(String(p.messageType || ""), MSG_TYPES),
      scope: "Public",
      references: Array.isArray(p.references) ? p.references.slice(0, 50).map((/** @type {any} */ r) => cleanText(r?.identifier, { maxLength: LIMITS.id, multiline: false })).filter(Boolean) : [],
      infos: [info],
      primary: info,
      severity: info.severity,
      source: { format: "nws-geojson", feedUrl: options.feedUrl ? safeUrl(options.feedUrl) : null },
      demo: false,
      geometryComplete: warnings.length === skippedBefore,
    },
  };
}

/**
 * Read the item links of an index feed: RSS 2.0, Atom, or an HTML page of links (SACHET).
 * Only https links are returned. Atom entries prefer a link of type application/cap+xml.
 * @param {unknown} text
 * @param {string} baseUrl
 * @param {{limit?: number}} [options]
 * @returns {{ok: true, format: "rss" | "atom" | "html-links", items: {url: string, title: string, updated: string | null}[]} | {ok: false, errors: string[]}}
 */
export function parseCapIndex(text, baseUrl, options = {}) {
  const limit = options.limit ?? 100;
  if (typeof text !== "string") return { ok: false, errors: ["index is not text"] };
  /** @param {string} raw */
  const resolve = (raw) => {
    try {
      const base = new URL(baseUrl);
      const next = new URL(raw.trim(), base);
      if (next.origin !== base.origin) return null;
      return safeUrl(next.href);
    } catch { return null; }
  };
  const doc = parseXml(text, { maxChars: 5_000_000 });
  if (doc.ok && doc.root.name === "rss") {
    const items = children(child(doc.root, "channel"), "item").slice(0, limit).map((item) => ({
      url: resolve(childText(item, "link")),
      title: cleanText(childText(item, "title"), { maxLength: 300, multiline: false }),
      updated: toIso(childText(item, "pubDate")),
    })).filter((i) => i.url);
    return { ok: true, format: "rss", items: /** @type {any} */ (items) };
  }
  if (doc.ok && doc.root.name === "feed") {
    const items = children(doc.root, "entry").slice(0, limit).map((entry) => {
      const links = children(entry, "link");
      const cap = links.find((l) => /application\/cap\+xml/i.test(l.attrs.type || "")) || links.find((l) => !l.attrs.rel || l.attrs.rel === "alternate") || links[0];
      return {
        url: cap ? resolve(cap.attrs.href || "") : null,
        title: cleanText(childText(entry, "title"), { maxLength: 300, multiline: false }),
        updated: toIso(childText(entry, "updated")),
      };
    }).filter((i) => i.url);
    return { ok: true, format: "atom", items: /** @type {any} */ (items) };
  }
  if (/<html[\s>]/i.test(text.slice(0, 2000))) {
    const items = [];
    const seen = new Set();
    const re = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (let m = re.exec(text); m && items.length < limit; m = re.exec(text)) {
      const url = resolve(m[1].replace(/&amp;/g, "&"));
      if (!url || url === resolve(baseUrl) || seen.has(url) || !/FetchXMLFile|\.(xml|cap)(\?|$)/i.test(url)) continue;
      seen.add(url);
      items.push({ url, title: cleanText(m[2].replace(/<[^>]*>/g, ""), { maxLength: 300, multiline: false }), updated: null });
    }
    return { ok: true, format: "html-links", items };
  }
  return { ok: false, errors: [doc.ok ? `unknown index format <${doc.root.qname}>` : `not a readable index: ${doc.error}`] };
}

/** Severity as a number for sorting (Extreme 4 .. Unknown 0). */
export function severityRank(/** @type {string} */ s) {
  return SEVERITY_RANK[/** @type {keyof SEVERITY_RANK} */ (s)] ?? 0;
}
