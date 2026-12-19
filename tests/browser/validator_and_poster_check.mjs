#!/usr/bin/env node
// Browser check for the community tools, in headless Chrome: the validator page checks real
// files and shows plain-language problems, and the demo poster renders with its QR code.
// It prints PASS or FAIL for each step, saves two screenshots, and exits 1 on any FAIL.
//
//   node tests/browser/validator_and_poster_check.mjs [--chrome <path>] [--agentic-web <path>]
//
// It uses the challenge repo's Chrome launcher (../agentic-web/tests/linking/chrome), the same one
// the runtime check uses. Chrome is found from --chrome, then CHROME_PATH (set it once; see README).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveChrome } from "./chrome.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (/** @type {string} */ name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const AGENTIC = path.resolve(opt("--agentic-web") || path.join(ROOT, "..", "agentic-web"));
const CHROME_DIR = path.join(AGENTIC, "tests", "linking", "chrome");
const DEVTOOLS_PORT = 9791;
const SCREENS = path.join(ROOT, "dist", "screens");
const results = [];

/** @param {boolean} ok @param {string} label @param {string} [detail] */
function check(ok, label, detail = "") {
  results.push({ ok, label });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail ? `\n      ${detail}` : ""}`);
}

const MIME = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".css": "text/css" };

/** A static server for the lantern folder. Paths outside the folder are refused. */
function serve() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      let file = path.join(ROOT, decodeURIComponent(url.pathname));
      if (file.startsWith(ROOT) && existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
      if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("not found");
        return;
      }
      res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
      res.end(readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}` }));
  });
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // The poster the check renders. Make it first, so the check always has a current file.
  const made = spawnSync(process.execPath, [path.join(ROOT, "sites", "desk-template", "tools", "make-poster.mjs")], { encoding: "utf8" });
  check(made.status === 0, "the poster is generated from config/orgs.json", made.stdout + made.stderr);

  const { ChromeLauncher } = await import(pathToFileURL(path.join(CHROME_DIR, "chrome_launcher.mjs")).href);
  const { CdpClient } = await import(pathToFileURL(path.join(CHROME_DIR, "cdp_client.mjs")).href);
  let binary;
  try {
    binary = resolveChrome(args).path;
  } catch (error) {
    check(false, "Chrome is available", /** @type {Error} */ (error).message);
    return;
  }
  mkdirSync(SCREENS, { recursive: true });
  const { server, base } = await serve();
  const profile = mkdtempSync(path.join(tmpdir(), "lantern-browser-check-"));
  const launcher = new ChromeLauncher(binary, DEVTOOLS_PORT, profile, path.join(profile, "chrome.log"));
  let client = null;
  try {
    await launcher.start();
    client = await CdpClient.connect(DEVTOOLS_PORT);
    const { targetId } = await client.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await client.send("Target.attachToTarget", { targetId, flatten: true });
    await client.send("Page.enable", {}, sessionId);
    await client.send("Runtime.enable", {}, sessionId);
    await client.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 1100, deviceScaleFactor: 1, mobile: false }, sessionId);

    /** @param {string} expression */
    const evaluate = async (expression) => {
      const r = await client.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      return r.result ? r.result.value : undefined;
    };
    /** @param {string} expression @param {number} [ms] */
    const waitFor = async (expression, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await evaluate(expression)) return true;
        await sleep(100);
      }
      return false;
    };
    const screenshot = async (/** @type {string} */ name) => {
      const { data } = await client.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(SCREENS, name), Buffer.from(data, "base64"));
      return path.join("dist", "screens", name);
    };

    // ---- The validator page.
    await client.send("Page.navigate", { url: `${base}/tools/validator/` }, sessionId);
    check(await waitFor("document.readyState === 'complete' && !!document.getElementById('check')"), "the validator page loads");

    const shelters = JSON.parse(readFileSync(path.join(ROOT, "sites", "shelter-desk", "data", "shelters.json"), "utf8"));
    const care = JSON.parse(readFileSync(path.join(ROOT, "sites", "care-desk", "data", "care.json"), "utf8"));
    /** @param {string} text */
    const paste = async (text) => {
      await evaluate(`(() => { document.getElementById('text').value = ${JSON.stringify(text)}; document.getElementById('result').replaceChildren(); document.getElementById('check').click(); return true; })()`);
      await waitFor("document.querySelector('#result > div') !== null");
      return evaluate("document.getElementById('result').innerText");
    };

    const okShelters = await paste(JSON.stringify(shelters));
    check(/^OK: \d+ shelters in \d+ areas\. No problems found\./.test(okShelters), "a valid shelters file passes", okShelters);

    const okCare = await paste(JSON.stringify(care));
    check(/^OK: \d+ care resources in \d+ areas\. No problems found\./.test(okCare), "a valid care file passes", okCare);

    const broken = structuredClone(shelters);
    delete broken.shelters[2].name;
    broken.shelters[0].capacity.available = "lots";
    const badText = await paste(JSON.stringify(broken, null, 2));
    check(/problems to fix/.test(badText), "a broken shelters file lists its problems", badText);
    check(/Shelter 3 \(.*\) is missing "name"\./.test(badText), "a missing field is named in plain words", badText);
    check(/Shelter 1 \(.*\), field "capacity\.available" must be .*not text\./.test(badText), "a wrong type is named in plain words", badText);
    check(!/\/shelters\/|instancePath|#\//.test(badText), "no JSON pointers or schema jargon on the page", badText);
    const shot = await screenshot("validator-problems.png");
    console.log(`      screenshot: ${shot}`);

    const notJson = await paste('{"shelters": [');
    check(/not valid JSON/.test(notJson), "invalid JSON gets a plain message", notJson);
    const neither = await paste('{"hello": 1}');
    check(/neither a shelters file/.test(neither), "a file of neither kind is named", neither);

    // ---- The poster.
    await client.send("Page.navigate", { url: `${base}/dist/posters/demo-riverside-residents.html` }, sessionId);
    check(await waitFor("document.readyState === 'complete' && !!document.querySelector('figure.qr svg')"), "the poster renders its QR code");
    const posterText = await evaluate("document.body.innerText");
    check(/DEMO DATA: Riverside Residents Association/.test(posterText), "the poster names the organisation");
    check(/Muster points/.test(posterText) && /Key contacts/.test(posterText), "the poster lists muster points and key contacts");
    check(/https:\/\/riverside-desk\.example\.org\//.test(posterText), "the poster prints the URL its QR code points to (the org's deskUrl)");
    const posterShot = await screenshot("poster.png");
    console.log(`      screenshot: ${posterShot}`);
  } catch (error) {
    check(false, "the browser check ran to the end", /** @type {Error} */ (error).message);
  } finally {
    if (client) client.close();
    await launcher.stop();
    server.close();
  }
}

await main();
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\nBROWSER CHECK FAILED: ${failed} of ${results.length}` : `\nBROWSER CHECK PASSED: ${results.length} checks`);
process.exit(failed ? 1 : 0);
