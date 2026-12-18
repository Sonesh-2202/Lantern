// Finds the Chrome that the browser checks use. The order is:
//   1. --chrome <path> on the command line
//   2. the CHROME_PATH environment variable
//   3. the CHROME environment variable
//   4. the usual install paths on Windows
// If none exists, resolveChrome() throws one error that says what to set.
import { existsSync } from "node:fs";
import path from "node:path";

/** The standard Windows install locations of Google Chrome. */
function windowsDefaults() {
  return [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
  ];
}

/**
 * The Chrome executable to use.
 * @param {string[]} [argv]  The command-line arguments after the script name.
 * @returns {{path: string, source: string}}
 */
export function resolveChrome(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--chrome");
  /** @type {{source: string, path: string | undefined}[]} */
  const tried = [];
  if (i >= 0) tried.push({ source: "--chrome", path: argv[i + 1] });
  tried.push({ source: "CHROME_PATH", path: process.env.CHROME_PATH });
  tried.push({ source: "CHROME", path: process.env.CHROME });
  for (const p of windowsDefaults()) tried.push({ source: "the default Windows install", path: p });
  for (const t of tried) {
    if (t.path && existsSync(t.path)) return { path: t.path, source: t.source };
  }
  const given = tried.filter((t) => t.source !== "the default Windows install" && t.path).map((t) => `${t.source} = ${t.path}`);
  throw new Error([
    "Chrome was not found, so the browser check cannot run.",
    "Set CHROME_PATH once to the full path of Chrome, for example (PowerShell):",
    '  $env:CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
    "or pass --chrome <path> for one run.",
    given.length ? `Given but not found: ${given.join("; ")}` : "No path was given.",
    `Checked the default Windows locations: ${windowsDefaults().join("; ")}`,
  ].join("\n"));
}
