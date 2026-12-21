#!/usr/bin/env node
// Serves one Lantern site on localhost as a live site: its files, and its /api/* functions
// (api/<name>.js, called as /api/<name>/... or /api/<name>?...). The desks and the hub need
// the API routes, which the static server in agentic-web does not run.
//
//   node tools/serve-local.mjs <site folder> [--host 127.0.0.1] [--port 8790] [--open-as localhost]
//
// Like the official static server, only public files get Access-Control-Allow-Origin: *
// (the manifest, the network files, links.json, agent-mcp.json and .well-known). The API
// answers each handler's own headers. A .env file in the repo root is loaded for the server's
// environment (the hub's Otari key). The key is never printed.
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const site = args.find((a, i) => !a.startsWith("--") && (i === 0 || !args[i - 1].startsWith("--")));

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2", ".woff": "font/woff",
};
const PUBLIC = /^\/(agent-manifest\.json|links\.json|agent-mcp\.json|[^/]+\.network\.json|bridge\/agent-manifest\.json|\.well-known\/[^/]+)$/;

/**
 * Load the repo's .env into this process, if it exists. Keys are not printed.
 */
function loadDotEnv() {
  const file = path.join(ROOT, ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

/**
 * The server for one site folder.
 * @param {string} root  The site folder.
 * @returns {http.Server}
 */
export function createLocalServer(root) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) {
        const name = url.pathname.split("/")[2] || "";
        const file = path.join(root, "api", `${name}.js`);
        if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) return send(res, 404, "text/plain", "Not found");
        const mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
        if (typeof mod.default !== "function") return send(res, 500, "text/plain", "No handler");
        return await mod.default(req, res);
      }
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "text/plain", "Method not allowed");
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const file = path.resolve(root, `.${rel}`);
      if (!file.startsWith(path.resolve(root) + path.sep)) return send(res, 403, "text/plain", "Forbidden");
      const info = await stat(file).catch(() => null);
      if (!info || !info.isFile()) return send(res, 404, "text/plain", "Not found");
      const body = await readFile(file);
      const headers = { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" };
      if (PUBLIC.test(url.pathname)) headers["Access-Control-Allow-Origin"] = "*";
      res.writeHead(200, headers);
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      send(res, 500, "text/plain", "The local server could not answer.");
      console.error(`serve-local: ${url.pathname}: ${error && error.message}`);
    }
  });
}

/**
 * @param {http.ServerResponse} res
 * @param {number} status
 * @param {string} type
 * @param {string} text
 */
function send(res, status, type, text) {
  res.writeHead(status, { "Content-Type": type });
  res.end(text);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  if (!site) {
    console.error("usage: node tools/serve-local.mjs <site folder> [--host 127.0.0.1] [--port 8790] [--open-as localhost]");
    process.exit(2);
  }
  loadDotEnv();
  const root = path.resolve(site);
  const host = opt("--host", "127.0.0.1");
  const port = Number(opt("--port", "8080"));
  const server = createLocalServer(root);
  server.listen(port, host, () => {
    console.log(`serving ${path.relative(ROOT, root) || root} at http://${opt("--open-as", host)}:${port}/`);
  });
}
