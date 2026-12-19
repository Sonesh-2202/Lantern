// Posters: the demo config checks, bad configs are refused in plain words, every QR code
// scans back to its desk URL (decoded with jsqr), and text is escaped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { posterHtml, validateOrgs, qrSvg } from "../tools/lib/posters.mjs";

const ROOT = new URL("../", import.meta.url);
const REPO = new URL("../../../", import.meta.url);
const config = JSON.parse(readFileSync(new URL("config/orgs.json", ROOT), "utf8"));
const registry = JSON.parse(readFileSync(new URL("config/registry.json", REPO), "utf8"));

/** @param {any} org */
const demoOrg = (org = {}) => ({
  version: 1,
  orgs: [{
    id: "test-org-1", label: "DEMO DATA", name: "DEMO DATA: Test Residents",
    deskId: "shelter-desk", deskUrl: null,
    musterPoints: [{ name: "DEMO DATA: Park gate", address: "DEMO DATA: fictional" }],
    keyContacts: [{ role: "Warden", name: "DEMO DATA: Ms T", phone: "+91 00000 00001" }],
    ...org,
  }],
});

/**
 * Decode a QR code made by the same library as the poster, back to its text.
 * @param {string} text
 */
function decodeQr(text) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const { size, data } = qr.modules;
  const scale = 8;
  const quiet = 4;
  const side = (size + quiet * 2) * scale;
  const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const mx = Math.floor(x / scale) - quiet;
    const my = Math.floor(y / scale) - quiet;
    const dark = mx >= 0 && my >= 0 && mx < size && my < size && data[my * size + mx] === 1;
    const i = (y * side + x) * 4;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = dark ? 0 : 255;
    rgba[i + 3] = 255;
  }
  const found = jsQR(rgba, side, side);
  return found ? found.data : null;
}

test("posters: the demo organisation checks out and its poster points at the desk template's own URL", () => {
  const r = validateOrgs(config, registry);
  assert.equal(r.ok, true, r.ok ? "" : r.errors.join("; "));
  if (!r.ok) return;
  const org = r.orgs.find((o) => o.id === "demo-riverside-residents");
  assert.ok(org, "the demo org is in config/orgs.json");
  assert.equal(org.url, "https://riverside-desk.example.org/", "the URL is the org's deskUrl, because the template is not in the registry");
  assert.equal(org.label, "DEMO DATA");
});

test("posters: each QR code scans back to its desk URL", () => {
  for (const url of ["http://localhost:8792/", "https://shelter-desk.example.org/", "https://example.org/a?b=c"]) {
    assert.equal(decodeQr(url), url, url);
  }
  return qrSvg("http://localhost:8792/").then((svg) => {
    assert.match(svg, /^<\?xml|^<svg/);
    assert.match(svg, /<path /);
  });
});

test("posters: the page has the name, muster points, contacts, the QR and the DEMO label", async () => {
  const r = validateOrgs(config, registry);
  if (!r.ok) throw new Error(r.errors.join("; "));
  const org = r.orgs[0];
  const html = await posterHtml(org);
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes(org.name));
  for (const m of org.musterPoints) assert.ok(html.includes(m.name), m.name);
  for (const k of org.keyContacts) assert.ok(html.includes(k.phone), k.phone);
  assert.match(html, /DEMO DATA: fictional poster, not for real use/);
  assert.match(html, /<svg/);
  assert.ok(html.includes(org.url));
  assert.doesNotMatch(html, /<script/i);
});

test("posters: refused with plain words when the config is wrong", () => {
  const cases = [
    [{ deskId: "no-such-desk" }, /is not an entry in config\/registry\.json/],
    [{ name: "Riverside Residents" }, /must start with "DEMO DATA:"/],
    [{ deskUrl: "javascript:alert(1)" }, /deskUrl must be an http or https address/],
    [{ keyContacts: [{ role: "Warden", name: "X", phone: "call me" }] }, /needs a phone number/],
    [{ musterPoints: [] }, /1 to 10 muster points/],
    [{ label: "REAL" }, /label must be null or "DEMO DATA"/],
    [{ id: "Bad Id!" }, /id must be 3 to 60/],
  ];
  for (const [override, pattern] of cases) {
    const r = validateOrgs(demoOrg(override), registry);
    assert.equal(r.ok, false, JSON.stringify(override));
    if (!r.ok) assert.ok(r.errors.some((e) => pattern.test(e)), `${JSON.stringify(override)}: ${r.errors.join(" | ")}`);
  }
  assert.equal(validateOrgs({ version: 2, orgs: [] }, registry).ok, false);
});

test("posters: a real organisation's text is escaped, never rendered", async () => {
  const r = validateOrgs(demoOrg({ label: null, name: `<img src=x onerror="alert(1)">Ward & Co`, musterPoints: [{ name: "<b>gate</b>" }] }), registry);
  assert.equal(r.ok, true, r.ok ? "" : r.errors.join("; "));
  if (!r.ok) return;
  const html = await posterHtml(r.orgs[0]);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>gate/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;Ward &amp; Co/);
  assert.doesNotMatch(html, /DEMO DATA: fictional poster/, "a real poster carries no DEMO banner");
});
