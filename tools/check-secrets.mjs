#!/usr/bin/env node
// Secret scan for the repository: the working tree, and every line ever added in the git history.
//
//   node tools/check-secrets.mjs [--tree-only] [--json] [--root <path>]
//
// What it covers:
//   working tree  every file git would publish: tracked files, and untracked files not ignored.
//                 A .env file that git ignores is not scanned, but its presence is reported.
//   history       every line added in any commit reachable from any ref (git log --all -p).
//
// What it finds: known key formats (Otari, OpenAI, Anthropic, AWS, GitHub, Slack, Google, private
// key blocks) and generic assignments such as api_key = "..." with a real-looking value.
// Placeholders (empty, example, your, <...>, $VAR, process.env, changeme) are ignored.
//
// Allowlist: .secrets-allowlist at the repo root holds the SHA-256 digests of exact values that are
// known fakes used by tests. The digest is stored, never the value.
//
// Limit: a clean result means no known pattern was found. It does not prove that no secret exists.
//
// Exit 0: nothing found. Exit 1: a finding. Exit 2: the scan could not run. Matched values are never
// printed in full: each is shown as its first 4 and last 2 characters.
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const args = process.argv.slice(2);
const treeOnly = args.includes("--tree-only");
const asJson = args.includes("--json");
const rootArg = args.indexOf("--root");
const ROOT = path.resolve(rootArg >= 0 ? args[rootArg + 1] : path.join(fileURLToPath(new URL(".", import.meta.url)), ".."));
const MAX_BYTES = 2 * 1024 * 1024;

const PATTERNS = [
  ["Otari key", /\botk_v1_(?:eu_)?[A-Za-z0-9_]{16,}/g],
  ["OpenAI-style key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ["AWS access key ID", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ["GitHub token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/g],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["private key block", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g],
  // A quoted literal in source or JSON, or an env-style NAME_KEY=value line. Identifiers are not matched.
  ["secret assignment", /\b(?:api[_-]?key|apikey|secret|token|password|passwd)\b["']?\s*[:=]\s*(["'])([^"'\s]{16,})\1/gi, 2],
  ["secret assignment", /^\s*[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*([^\s#"'`]{16,})\s*$/gm, 1],
];
const PLACEHOLDER = /example|your|xxx|<|>|\$|process\.env|redacted|changeme|placeholder|dummy|fake|sample|\.\.\./i;

/**
 * Digests of the fake values the tests use, from .secrets-allowlist.
 * @returns {Set<string>}
 */
function allowlist() {
  const file = path.join(ROOT, ".secrets-allowlist");
  if (!existsSync(file)) return new Set();
  return new Set(readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[0-9a-f]{64}$/.test(l)));
}

/** @param {string} value */
const digest = (value) => createHash("sha256").update(value).digest("hex");

/** @param {string} value */
const preview = (value) => (value.length <= 8 ? "****" : `${value.slice(0, 4)}…${value.slice(-2)}`);

/**
 * Find secret matches in one line of text.
 * @param {string} text
 * @param {Set<string>} allowed
 * @returns {{pattern: string, preview: string}[]}
 */
function scanText(text, allowed) {
  const out = [];
  for (const [name, re, group] of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const value = group ? m[group] : m[0];
      if (name === "secret assignment" && PLACEHOLDER.test(value)) continue;
      if (allowed.has(digest(value))) continue;
      out.push({ pattern: name, preview: preview(value) });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return out;
}

/**
 * The files git would publish: tracked, plus untracked and not ignored.
 * @returns {Promise<string[]>}
 */
async function publishedFiles() {
  const { stdout } = await execFileAsync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(stdout.split("\0").filter(Boolean))];
}

/**
 * Scan the working tree.
 * @param {Set<string>} allowed
 */
async function scanTree(allowed) {
  const findings = [];
  for (const rel of await publishedFiles()) {
    const file = path.join(ROOT, rel);
    if (!existsSync(file)) continue;
    const info = statSync(file);
    if (!info.isFile() || info.size > MAX_BYTES) continue;
    const buffer = readFileSync(file);
    if (buffer.subarray(0, 8000).includes(0)) continue;
    const lines = buffer.toString("utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const hit of scanText(line, allowed)) findings.push({ where: "working tree", file: rel, line: i + 1, ...hit });
    });
  }
  // A local .env is ignored by git, so it is not published. It is reported, not scanned.
  const ignored = [".env", ".env.local"].filter((f) => existsSync(path.join(ROOT, f)));
  return { findings, notes: ignored.map((f) => `${f} exists locally and is git-ignored (not scanned, not published)`) };
}

/**
 * Scan every added line in the history, streaming git's patch output.
 * @param {Set<string>} allowed
 * @returns {Promise<{findings: object[], commits: number}>}
 */
function scanHistory(allowed) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["log", "--all", "-p", "--no-color", "-U0", "--format=commit %H"], { cwd: ROOT });
    const rl = createInterface({ input: child.stdout });
    const findings = [];
    let commit = "";
    let file = "";
    let commits = 0;
    rl.on("line", (line) => {
      if (line.startsWith("commit ")) { commit = line.slice(7, 19); commits += 1; return; }
      if (line.startsWith("+++ b/")) { file = line.slice(6); return; }
      if (line.startsWith("+++ ") || line.startsWith("--- ")) return;
      if (!line.startsWith("+")) return;
      for (const hit of scanText(line.slice(1), allowed)) findings.push({ where: "history", commit, file, ...hit });
    });
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve({ findings, commits }) : reject(new Error(`git log failed: ${stderr.trim()}`))));
  });
}

/**
 * Run the scan and print the result.
 * @returns {Promise<number>}
 */
async function main() {
  if (!existsSync(path.join(ROOT, ".git"))) {
    console.error(`secret scan: ${ROOT} is not a git repository`);
    return 2;
  }
  const allowed = allowlist();
  const tree = await scanTree(allowed);
  const history = treeOnly ? { findings: [], commits: 0 } : await scanHistory(allowed);
  const findings = [...tree.findings, ...history.findings];
  if (asJson) {
    console.log(JSON.stringify({ findings, notes: tree.notes, commitsScanned: treeOnly ? null : history.commits }, null, 2));
  } else {
    for (const f of findings) {
      const where = f.where === "history" ? `commit ${f.commit} ${f.file}` : `${f.file}:${f.line}`;
      console.log(`FOUND  ${f.pattern}  ${where}  ${f.preview}`);
    }
    for (const note of tree.notes) console.log(`note   ${note}`);
    const treeCount = tree.findings.length;
    const historyCount = history.findings.length;
    console.log(treeOnly
      ? `secret scan: ${treeCount} finding(s) in working tree (history skipped)`
      : `secret scan: ${treeCount} finding(s) in working tree, ${historyCount} in history (${history.commits} commits)`);
    if (findings.length === 0) console.log("secret scan: clean (working tree and history)");
  }
  return findings.length ? 1 : 0;
}

main().then(
  (code) => { process.exitCode = code; },
  (error) => { console.error(`secret scan could not run: ${error.message}`); process.exitCode = 2; },
);

export { PATTERNS, scanText, digest };
