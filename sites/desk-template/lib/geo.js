// geo.js: distances, containment tests and geohash coarsening. Pure functions.

/** @typedef {{lat: number, lon: number}} LatLon */
/** @typedef {[number, number, number, number]} BBox  [south, west, north, east] */
/** @typedef {{center: LatLon, radiusKm: number}} Circle */

export const EARTH_RADIUS_KM = 6371.0088;
const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

/** Approximate geohash cell size (width x height, km) at the equator, by length. */
export const GEOHASH_CELL_KM = Object.freeze({
  1: [5000, 5000], 2: [1250, 625], 3: [156, 156], 4: [39.1, 19.5],
  5: [4.89, 4.89], 6: [1.22, 0.61], 7: [0.153, 0.153], 8: [0.038, 0.019],
});

/**
 * @param {unknown} p
 * @returns {p is LatLon}
 */
export function isLatLon(p) {
  if (!p || typeof p !== "object") return false;
  const { lat, lon } = /** @type {any} */ (p);
  return typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

/** @param {number} d */
const rad = (d) => (d * Math.PI) / 180;

/**
 * Great-circle distance in km.
 * @param {LatLon} a
 * @param {LatLon} b
 */
export function haversineKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ray-casting point-in-ring test on the sphere (handles antimeridian wrapping and poles).
 * A ring is a list of [lat, lon] pairs.
 * Points exactly on an edge may fall either way.
 * @param {LatLon} point
 * @param {Array<[number, number]>} ring
 */
export function pointInRing(point, ring) {
  if (!Array.isArray(ring) || ring.length < 3 || !isLatLon(point)) return false;
  const x0 = point.lon;
  const y = point.lat;
  /** Wrap any angle delta into (-180, 180]. */
  const wrapDelta = (/** @type {number} */ d) => {
    let r = d;
    while (r > 180) r -= 360;
    while (r <= -180) r += 360;
    return r;
  };
  let totalDeltaLon = 0;
  let crossingsNorth = 0;
  let nearNorthPole = false;
  let nearSouthPole = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i];
    const [yj, xj] = ring[j];
    if (!Number.isFinite(yi) || !Number.isFinite(xi) || !Number.isFinite(yj) || !Number.isFinite(xj)) continue;
    const dx = wrapDelta(xi - xj);
    totalDeltaLon += dx;
    const wj = wrapDelta(xj - x0);
    const wi = wj + dx;
    // Count how many shortest-longitude edges cross the meridian lon = x0 strictly north of lat = y.
    const crossesMeridian = (wj < 0 && wi >= 0) || (wj >= 0 && wi < 0);
    if (crossesMeridian && dx !== 0) {
      const t = (0 - wj) / dx;
      const yCross = yj + t * (yi - yj);
      if (yCross > y) crossingsNorth += 1;
    }
    if (yi >= 75 && yj >= 75) nearNorthPole = true;
    if (yi <= -75 && yj <= -75) nearSouthPole = true;
  }
  const odd = crossingsNorth % 2 === 1;
  // A ring with ±360° longitude winding encloses one pole.
  if (Math.abs(Math.abs(totalDeltaLon) - 360) < 1e-6) {
    if (y >= 89.9999) return nearNorthPole;
    if (y <= -89.9999) return nearSouthPole;
    return nearNorthPole && !nearSouthPole ? !odd : odd;
  }
  return odd;
}

/**
 * @param {LatLon} point
 * @param {Circle} circle
 */
export function pointInCircle(point, circle) {
  return haversineKm(point, circle.center) <= circle.radiusKm;
}

/**
 * Bounding-box test. A box whose west edge is east of its east edge crosses the antimeridian.
 * @param {BBox} bbox
 * @param {LatLon} point
 */
export function bboxContains(bbox, point) {
  const [s, w, n, e] = bbox;
  if (point.lat < s || point.lat > n) return false;
  return w <= e ? point.lon >= w && point.lon <= e : point.lon >= w || point.lon <= e;
}

/**
 * Encode a point as a geohash.
 * @param {number} lat
 * @param {number} lon
 * @param {number} [precision]
 */
export function geohashEncode(lat, lon, precision = 5) {
  if (!isLatLon({ lat, lon })) throw new RangeError("invalid coordinates");
  const len = Math.max(1, Math.min(12, Math.floor(precision)));
  let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180;
  let hash = "";
  let bit = 0, ch = 0, even = true;
  while (hash.length < len) {
    if (even) {
      const mid = (lonLo + lonHi) / 2;
      if (lon >= mid) { ch = (ch << 1) | 1; lonLo = mid; } else { ch <<= 1; lonHi = mid; }
    } else {
      const mid = (latLo + latHi) / 2;
      if (lat >= mid) { ch = (ch << 1) | 1; latLo = mid; } else { ch <<= 1; latHi = mid; }
    }
    even = !even;
    if (++bit === 5) { hash += BASE32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

/**
 * @param {unknown} s
 * @returns {s is string}
 */
export function isGeohash(s) {
  return typeof s === "string" && /^[0-9b-hjkmnp-z]{1,12}$/.test(s);
}

/**
 * Bounds of a geohash cell.
 * @param {string} hash
 * @returns {{south: number, west: number, north: number, east: number}}
 */
export function geohashBounds(hash) {
  if (!isGeohash(hash)) throw new RangeError("invalid geohash");
  let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180, even = true;
  for (const c of hash) {
    const v = BASE32.indexOf(c);
    for (let b = 4; b >= 0; b--) {
      const on = (v >> b) & 1;
      if (even) { const mid = (lonLo + lonHi) / 2; if (on) lonLo = mid; else lonHi = mid; }
      else { const mid = (latLo + latHi) / 2; if (on) latLo = mid; else latHi = mid; }
      even = !even;
    }
  }
  return { south: latLo, west: lonLo, north: latHi, east: lonHi };
}

/**
 * Centre of a geohash cell and the distance from the centre to a corner, in km.
 * @param {string} hash
 * @returns {{lat: number, lon: number, halfDiagonalKm: number}}
 */
export function geohashDecode(hash) {
  const b = geohashBounds(hash);
  const center = { lat: (b.south + b.north) / 2, lon: (b.west + b.east) / 2 };
  return { ...center, halfDiagonalKm: haversineKm(center, { lat: b.north, lon: b.east }) };
}

/**
 * Round a coordinate to a number of decimal places.
 * @param {number} v
 * @param {number} dp
 */
export function roundCoord(v, dp) {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}
