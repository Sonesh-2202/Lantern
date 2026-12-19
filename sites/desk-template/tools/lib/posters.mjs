// Posters for organisations: one printable page with the organisation's name, its muster
// points, its key contacts, and a QR code to the organisation's desk URL.
//
// The QR code is made by the `qrcode` package (MIT, one well-known dependency, SVG output),
// and the tests decode every generated code with `jsqr` to confirm it scans back to its URL.
import QRCode from "qrcode";
import { escapeHtml } from "../../lib/index.js";

export const POSTER_NOTE = "Lantern supports official warnings. It does not replace them. In danger, call your local emergency number.";
const DEMO = "DEMO DATA";
const DEMO_PREFIX = "DEMO DATA:";
const PHONE = /^[+0-9 ()-]{5,30}$/;

/**
 * @typedef {object} Org
 * @property {string} id
 * @property {string | null} label
 * @property {string} name
 * @property {string} deskId
 * @property {string | null} deskUrl
 * @property {{name: string, address?: string}[]} musterPoints
 * @property {{role: string, name: string, phone: string}[]} keyContacts
 */

/**
 * Check the organisations config against the registry. Returns the problems in plain words.
 * @param {unknown} config
 * @param {{desks: {id: string, origin: string}[]}} registry
 * @returns {{ok: true, orgs: (Org & {url: string})[]} | {ok: false, errors: string[]}}
 */
export function validateOrgs(config, registry) {
  /** @type {string[]} */
  const errors = [];
  const c = /** @type {any} */ (config);
  if (!c || c.version !== 1) errors.push("orgs.json: version must be 1");
  if (!c || !Array.isArray(c.orgs) || c.orgs.length < 1 || c.orgs.length > 50) {
    return { ok: false, errors: [...errors, "orgs.json: list 1 to 50 organisations"] };
  }
  const ids = new Set();
  /** @type {(Org & {url: string})[]} */
  const orgs = [];
  for (const [i, o] of c.orgs.entries()) {
    const at = `orgs[${i}]${o && o.id ? ` (${o.id})` : ""}`;
    if (!o || typeof o !== "object") { errors.push(`${at}: not an object`); continue; }
    if (typeof o.id !== "string" || !/^[a-z0-9-]{3,60}$/.test(o.id)) errors.push(`${at}: id must be 3 to 60 lower-case letters, digits or dashes`);
    else if (ids.has(o.id)) errors.push(`${at}: duplicate id`);
    ids.add(o.id);
    if (o.label !== null && o.label !== DEMO) errors.push(`${at}: label must be null or "${DEMO}"`);
    const labelled = o.label === DEMO;
    if (typeof o.name !== "string" || !o.name.trim() || o.name.length > 120) errors.push(`${at}: name is required, up to 120 characters`);
    else if (labelled && !o.name.startsWith(DEMO_PREFIX)) errors.push(`${at}: a DEMO organisation's name must start with "${DEMO_PREFIX}"`);
    const desk = registry.desks.find((d) => d.id === o.deskId);
    // A desk that is not in the registry (a template, or a desk not yet listed) needs its own deskUrl.
    const hasOwnUrl = typeof o.deskUrl === "string" && o.deskUrl !== "";
    if (!desk && !hasOwnUrl) errors.push(`${at}: deskId "${o.deskId}" is not an entry in config/registry.json, and no deskUrl is set`);
    let url = null;
    if (o.deskUrl !== null && o.deskUrl !== undefined) {
      try {
        const u = new URL(String(o.deskUrl));
        if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("not http");
        url = u.href;
      } catch { errors.push(`${at}: deskUrl must be an http or https address, or null`); }
    } else if (desk) {
      url = new URL("/", desk.origin).href;
    }
    if (!Array.isArray(o.musterPoints) || o.musterPoints.length < 1 || o.musterPoints.length > 10) {
      errors.push(`${at}: 1 to 10 muster points`);
    } else for (const [j, m] of o.musterPoints.entries()) {
      if (!m || typeof m.name !== "string" || !m.name.trim() || m.name.length > 120) errors.push(`${at}: muster point ${j + 1} needs a name of up to 120 characters`);
      else if (labelled && !m.name.startsWith(DEMO_PREFIX)) errors.push(`${at}: a DEMO muster point must start with "${DEMO_PREFIX}"`);
      if (m && m.address !== undefined && (typeof m.address !== "string" || m.address.length > 200)) errors.push(`${at}: muster point ${j + 1} address is up to 200 characters`);
    }
    if (!Array.isArray(o.keyContacts) || o.keyContacts.length > 10) errors.push(`${at}: up to 10 key contacts`);
    else for (const [j, k] of o.keyContacts.entries()) {
      if (!k || typeof k.role !== "string" || !k.role.trim() || k.role.length > 60) errors.push(`${at}: contact ${j + 1} needs a role of up to 60 characters`);
      if (!k || typeof k.name !== "string" || !k.name.trim() || k.name.length > 120) errors.push(`${at}: contact ${j + 1} needs a name of up to 120 characters`);
      if (!k || typeof k.phone !== "string" || !PHONE.test(k.phone)) errors.push(`${at}: contact ${j + 1} needs a phone number (digits, spaces, + ( ) -)`);
    }
    if (url) orgs.push({ ...o, url });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, orgs };
}

/**
 * The QR code for a URL, as an SVG string.
 * @param {string} url
 * @returns {Promise<string>}
 */
export function qrSvg(url) {
  return QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#000000", light: "#ffffff" } });
}

/**
 * The printable poster for one organisation. Every text value is escaped; the QR SVG is
 * generated here and is the only markup inserted as it is.
 * @param {Org & {url: string}} org
 * @returns {Promise<string>}
 */
export async function posterHtml(org) {
  const svg = await qrSvg(org.url);
  const esc = escapeHtml;
  const banner = org.label === DEMO ? `<p class="banner">${esc("DEMO DATA: fictional poster, not for real use")}</p>` : "";
  const muster = org.musterPoints.map((m) => `<li><strong>${esc(m.name)}</strong>${m.address ? `<br>${esc(m.address)}` : ""}</li>`).join("");
  const contacts = org.keyContacts.length
    ? org.keyContacts.map((k) => `<li><strong>${esc(k.role)}:</strong> ${esc(k.name)}, ${esc(k.phone)}</li>`).join("")
    : "<li>None listed.</li>";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(org.name)}: Lantern poster</title>
<style>
@page { size: A4; margin: 12mm; }
body { font-family: system-ui, sans-serif; color: #000; background: #fff; max-width: 180mm; margin: 0 auto; line-height: 1.35; }
h1 { font-size: 22pt; margin: 6pt 0; }
h2 { font-size: 14pt; margin: 12pt 0 4pt; border-bottom: 1px solid #000; }
.banner { border: 3px solid #000; padding: 4pt; font-weight: bold; text-align: center; }
.qr { width: 70mm; margin: 6pt auto; }
.qr svg { width: 100%; height: auto; }
.url { font-family: monospace; text-align: center; word-break: break-all; }
.note { font-size: 10pt; margin-top: 14pt; }
</style>
</head>
<body>
${banner}
<h1>${esc(org.name)}</h1>
<p>Scan the code to open your household plan on your phone.</p>
<figure class="qr" aria-label="QR code to ${esc(org.url)}">${svg}</figure>
<p class="url">${esc(org.url)}</p>
<h2>Muster points</h2>
<ol>${muster}</ol>
<h2>Key contacts</h2>
<ul>${contacts}</ul>
<p class="note">${esc(POSTER_NOTE)}</p>
</body>
</html>
`;
}
