// Shared server environment helpers and Upstash/Vercel KV REST pipeline helper.
// Accepts both UPSTASH_REDIS_REST_* and Vercel Marketplace KV_REST_API_* env vars.

const DEFAULT_TIMEOUT_MS = 8000;

/**
 * True when running in a production environment.
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function isProductionEnv(env) {
  return env.LANTERN_ENV === "production" || env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
}

/**
 * True when the deployment must use shared Redis/KV (production or Vercel Preview).
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function requiresSharedStore(env) {
  return isProductionEnv(env) || env.VERCEL_ENV === "preview";
}

/**
 * Validate an upstream base URL. Requires https:// (http:// localhost allowed only when not in production/preview),
 * rejects credentials/query/fragment, and returns normalized origin + pathname without trailing slash.
 * @param {string | undefined} raw
 * @param {string} fallback
 * @param {{allowLocalHttp?: boolean}} [options]
 * @returns {{ok: true, url: string} | {ok: false, reason: string}}
 */
export function validateBaseUrl(raw, fallback, options = {}) {
  const allowLocalHttp = options.allowLocalHttp === true;
  const candidate = String(raw || "").trim() || fallback;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: "Configured upstream base URL is invalid." };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, reason: "Configured upstream base URL must not include credentials, query, or hash." };
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(allowLocalHttp && parsed.protocol === "http:" && isLocal)) {
    return { ok: false, reason: "Configured upstream base URL must use https://." };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${parsed.origin}${cleanPath}` };
}

/**
 * Resolve Upstash Redis / Vercel Marketplace KV REST credentials.
 * Requires https:// (or http:// localhost when not in production/preview).
 * @param {Record<string, string | undefined>} env
 * @returns {{url: string, token: string, source: "upstash" | "kv" | null}}
 */
export function resolveRedisConfig(env) {
  const allowLocalHttp = !requiresSharedStore(env);
  const upstashRaw = String(env.UPSTASH_REDIS_REST_URL || "").trim();
  const upstashToken = String(env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (upstashRaw && upstashToken) {
    const checked = validateBaseUrl(upstashRaw, "", { allowLocalHttp });
    if (checked.ok) return { url: checked.url, token: upstashToken, source: "upstash" };
  }
  const kvRaw = String(env.KV_REST_API_URL || "").trim();
  const kvToken = String(env.KV_REST_API_TOKEN || "").trim();
  if (kvRaw && kvToken) {
    const checked = validateBaseUrl(kvRaw, "", { allowLocalHttp });
    if (checked.ok) return { url: checked.url, token: kvToken, source: "kv" };
  }
  return { url: "", token: "", source: null };
}

/**
 * True when either Upstash Redis or Vercel Marketplace KV credentials are present and valid.
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function hasRedisConfig(env) {
  return resolveRedisConfig(env).source !== null;
}

/**
 * Execute Redis commands in a single Upstash REST /pipeline call.
 * Throws when Redis cannot be reached, returns unexpected JSON, or refuses a command.
 * @param {{url: string, token: string}} config
 * @param {(string | number)[][]} commands
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [timeoutMs]
 * @returns {Promise<unknown[]>}
 */
export async function redisPipeline(config, commands, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const response = await fetchImpl(`${config.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    credentials: "omit",
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status >= 300 && response.status < 400) throw new Error("the DEMO store redirected unexpectedly");
  if (!response.ok) throw new Error(`the DEMO store answered ${response.status}`);
  const out = await response.json();
  if (!Array.isArray(out) || out.length !== commands.length) {
    throw new Error("the DEMO store answered in an unexpected form");
  }
  for (const item of out) {
    if (item && item.error) throw new Error("the DEMO store refused a command");
  }
  return out.map((item) => item.result);
}
