// The demo model proxy (Phase 5). Supports Otari (default) or Nebius Token Factory (OpenAI-compatible).
//
//   POST /api/llm/chat/completions   OpenAI-compatible chat request, forwarded to the configured provider
//   GET  /api/llm/status             the state flag the page shows
//
// The proxy is publisher-funded: the visitor sends no key, and the API key is read from the
// server environment (OTARI_API_KEY or NEBIUS_API_KEY). When the model cannot answer, the proxy
// never fails silently and never returns upstream error text. It answers 503 with a state, and
// the page switches to deterministic mode and shows that state.
//
// Provider selection:
//   LLM_PROVIDER=nebius (or NEBIUS_API_KEY set without OTARI_API_KEY) -> Nebius Token Factory
//   otherwise                                                          -> Otari (default)
//
// States: live | disabled | expired | budget_refused | unavailable.
//   disabled       LLM_PROXY_DISABLED=1 (the kill switch)
//   expired        credits expire date has passed, or upstream says the key has expired
//   budget_refused LLM_PROXY_MAX_CALLS calls were made by this instance, or upstream returns 402
//   unavailable    no key, the key is refused, upstream is busy or down, or the request timed out

export const STATES = Object.freeze(["live", "disabled", "expired", "budget_refused", "unavailable"]);

const DEFAULT_MODEL = "alibaba/qwen3.8-flash";
const DEFAULT_BASE = "https://api.otari.ai/api/v1";
const DEFAULT_NEBIUS_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const DEFAULT_NEBIUS_FALLBACK_MODEL = "zai-org/GLM-5.3-Flash";
const DEFAULT_NEBIUS_BASE = "https://api.tokenfactory.nebius.com/v1";
const DEFAULT_MAX_CALLS = 200;
const UPSTREAM_TIMEOUT_MS = 45000;
const MAX_BODY_CHARS = 64_000;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 8000;
const MAX_TOKENS = 1024;
const ROLES = ["system", "user", "assistant", "tool"];

/** Plain reasons the page can show. Never an upstream error text. */
const REASONS = Object.freeze({
  live: "The demo model is answering.",
  disabled: "The demo model is switched off by its operator.",
  expired: "The demo model's credits have expired.",
  budget_refused: "The demo model has no budget left for now.",
  unavailable: "The demo model is not reachable right now.",
  budget_store_missing: "The demo model's budget store is not configured.",
});

/** @param {Record<string, string | undefined>} env */
function isProductionEnv(env) {
  return env.LANTERN_ENV === "production" || env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
}

/** @param {Record<string, string | undefined>} env */
function hasUpstashConfig(env) {
  const hasUpstash = String(env.UPSTASH_REDIS_REST_URL || "").trim() !== "" && String(env.UPSTASH_REDIS_REST_TOKEN || "").trim() !== "";
  const hasKv = String(env.KV_REST_API_URL || "").trim() !== "" && String(env.KV_REST_API_TOKEN || "").trim() !== "";
  return hasUpstash || hasKv;
}

/** Calls made by this instance, for the budget refusal. Each instance keeps its own count. */
const usage = { calls: 0 };

/** Start the count again. For tests only. */
export function resetUsage() {
  usage.calls = 0;
}

/**
 * Resolve the active upstream provider configuration from env vars.
 * Never returns or logs secrets in HTTP responses.
 * @param {Record<string, string | undefined>} env
 */
export function resolveProvider(env) {
  const explicit = String(env.LLM_PROVIDER || "").trim().toLowerCase();
  const hasNebiusKey = Boolean(String(env.NEBIUS_API_KEY || "").trim());
  const hasOtariKey = Boolean(String(env.OTARI_API_KEY || "").trim());
  const useNebius = explicit === "nebius" || (explicit === "" && hasNebiusKey && !hasOtariKey);
  if (useNebius) {
    return {
      provider: "nebius",
      apiKey: env.NEBIUS_API_KEY || "",
      baseUrl: (env.NEBIUS_BASE_URL || DEFAULT_NEBIUS_BASE).replace(/\/$/, ""),
      model: env.NEBIUS_MODEL || DEFAULT_NEBIUS_MODEL,
      fallbackModel: env.NEBIUS_FALLBACK_MODEL !== undefined ? env.NEBIUS_FALLBACK_MODEL : DEFAULT_NEBIUS_FALLBACK_MODEL,
      creditsExpire: env.NEBIUS_CREDITS_EXPIRE || env.OTARI_CREDITS_EXPIRE || "",
    };
  }
  return {
    provider: "otari",
    apiKey: env.OTARI_API_KEY || "",
    baseUrl: (env.OTARI_BASE_URL || DEFAULT_BASE).replace(/\/$/, ""),
    model: env.OTARI_MODEL || DEFAULT_MODEL,
    fallbackModel: "",
    creditsExpire: env.OTARI_CREDITS_EXPIRE || "",
  };
}

/**
 * The state the proxy is in right now, from configuration and this instance's count.
 * Does not call the model, so the status page costs nothing.
 *
 * :param env: The environment (process.env in production).
 * :param now: The current time in ms.
 * :return: {state, mode, reason, model, provider}; mode is demo_proxy only when live.
 */
export function proxyState(env, now = Date.now()) {
  const cfg = resolveProvider(env);
  const pick = (state, reason = REASONS[state]) => ({ state, mode: state === "live" ? "demo_proxy" : "deterministic", reason, model: cfg.model, provider: cfg.provider });
  if (env.LLM_PROXY_DISABLED === "1") return pick("disabled");
  if (cfg.creditsExpire) {
    const expires = Date.parse(cfg.creditsExpire);
    // Fail closed on malformed expiry date.
    if (!Number.isFinite(expires) || now >= expires) return pick("expired");
  }
  // Fail closed in production when Upstash is not configured for shared budget/rate-limit enforcement.
  if (isProductionEnv(env) && !hasUpstashConfig(env)) return pick("unavailable", REASONS.budget_store_missing);
  if (usage.calls >= maxCalls(env)) return pick("budget_refused");
  if (!cfg.apiKey) return pick("unavailable");
  return pick("live");
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {number}
 */
function maxCalls(env) {
  if (env.LLM_PROXY_MAX_CALLS === undefined || env.LLM_PROXY_MAX_CALLS === "") return DEFAULT_MAX_CALLS;
  const n = Number(env.LLM_PROXY_MAX_CALLS);
  // Fail closed (0 calls allowed) on invalid or negative explicit values.
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

/**
 * Keep only the request fields the model accepts, with bounds. A field the proxy does not
 * know is dropped (Otari rejects some parameters, such as response_format, with a 400).
 *
 * :param body: The parsed request body.
 * :return: {ok, request} or {ok: false, reason}.
 */
export function cleanRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "The request must be a JSON object." };
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > MAX_MESSAGES) {
    return { ok: false, reason: `messages must be a list of 1 to ${MAX_MESSAGES} items.` };
  }
  const messages = [];
  for (const m of body.messages) {
    if (!m || typeof m !== "object" || !ROLES.includes(m.role)) return { ok: false, reason: "Each message needs a known role." };
    const content = typeof m.content === "string" ? m.content : null;
    if (m.role !== "assistant" && typeof content !== "string") return { ok: false, reason: "Message content must be text." };
    if (typeof content === "string" && content.length > MAX_MESSAGE_CHARS) return { ok: false, reason: "A message is too long." };
    const out = { role: m.role, content };
    if (typeof m.name === "string" && m.name.length <= 80) out.name = m.name;
    if (Array.isArray(m.tool_calls)) out.tool_calls = m.tool_calls.slice(0, 8);
    if (typeof m.tool_call_id === "string" && m.tool_call_id.length <= 120) out.tool_call_id = m.tool_call_id;
    messages.push(out);
  }
  const request = { messages };
  if (Array.isArray(body.tools) && body.tools.length) {
    const tools = body.tools.slice(0, 16).filter((t) => t && t.type === "function" && t.function && typeof t.function.name === "string");
    if (tools.length) request.tools = tools;
  }
  if (request.tools && (body.tool_choice === "auto" || body.tool_choice === "none" || body.tool_choice === "required")) {
    request.tool_choice = body.tool_choice;
  }
  if (body.stream === true) request.stream = true;
  return { ok: true, request };
}

/**
 * Wrap a non-streaming OpenAI chat completion JSON object as a valid SSE payload so the
 * vendored browser runtime (_readSse) parses content, tool_calls and finish_reason identically.
 * @param {any} data
 * @returns {string}
 */
export function jsonCompletionToSse(data) {
  const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
  const msg = choice?.message || {};
  /** @type {any} */
  const delta = {};
  if (typeof msg.role === "string") delta.role = msg.role;
  if (typeof msg.content === "string") delta.content = msg.content;
  if (Array.isArray(msg.tool_calls)) {
    delta.tool_calls = msg.tool_calls.map((tc, index) => ({ index, ...tc }));
  }
  const chunk = {
    id: data?.id,
    object: "chat.completion.chunk",
    created: data?.created,
    model: data?.model,
    choices: [{ index: choice?.index ?? 0, delta, finish_reason: choice?.finish_reason ?? null }],
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`;
}

/**
 * Turn Otari's HTTP status into a state. The upstream body is read only for the expiry check
 * and never returned.
 *
 * :param status: The HTTP status.
 * :param bodyText: The upstream body, read for keywords only.
 * :param expired: True when the credit date has passed.
 * :return: The state.
 */
export function stateForUpstream(status, bodyText, expired) {
  if (status === 401 && (expired || /expired/i.test(bodyText))) return "expired";
  if (status === 402) return "budget_refused";
  return "unavailable";
}

/**
 * Answer one chat request. Pure apart from the injected fetch.
 *
 * :param input: {env, body, now, fetchImpl}.
 * :return: {status, body, state}. body is the JSON to send.
 */
export async function answerChat({ env, body, now = Date.now(), fetchImpl = fetch }) {
  const state = proxyState(env, now);
  if (state.state !== "live") return degraded(state.state, state.reason);
  const cfg = resolveProvider(env);
  const cleaned = cleanRequest(body);
  if (!cleaned.ok) return { status: 400, state: "live", body: { ok: false, reason: cleaned.reason } };
  const wantsStream = cleaned.request.stream === true;
  usage.calls += 1;
  const modelsToTry = [cfg.model];
  if (cfg.fallbackModel && cfg.fallbackModel !== cfg.model) {
    modelsToTry.push(cfg.fallbackModel);
  }
  let lastDegraded = degraded("unavailable", REASONS.unavailable);
  for (let i = 0; i < modelsToTry.length; i += 1) {
    const model = modelsToTry[i];
    const isLast = i === modelsToTry.length - 1;
    const upstreamBody = { ...cleaned.request, model, max_tokens: MAX_TOKENS, temperature: 0.2 };
    if (!wantsStream) delete upstreamBody.stream;
    let response;
    try {
      response = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: wantsStream ? "text/event-stream, application/json" : "application/json", authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify(upstreamBody),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      lastDegraded = degraded("unavailable", REASONS.unavailable);
      if (!isLast) continue;
      usage.calls = Math.max(0, usage.calls - 1);
      return lastDegraded;
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const expiredMs = cfg.creditsExpire ? Date.parse(cfg.creditsExpire) : NaN;
      const expired = Number.isFinite(expiredMs) && now >= expiredMs;
      const next = stateForUpstream(response.status, text, expired);
      lastDegraded = degraded(next, REASONS[next]);
      if (!isLast && next === "unavailable" && response.status !== 401) continue;
      if (next === "unavailable") usage.calls = Math.max(0, usage.calls - 1);
      return lastDegraded;
    }
    const ctype = String(response.headers?.get?.("content-type") || "").toLowerCase();
    if (wantsStream && ctype.includes("text/event-stream")) {
      const sseText = await response.text().catch(() => "");
      if (!sseText.includes("data:")) {
        lastDegraded = degraded("unavailable", REASONS.unavailable);
        if (!isLast) continue;
        usage.calls = Math.max(0, usage.calls - 1);
        return lastDegraded;
      }
      return { status: 200, state: "live", contentType: "text/event-stream; charset=utf-8", body: sseText };
    }
    let data;
    try {
      data = await response.json();
    } catch {
      lastDegraded = degraded("unavailable", REASONS.unavailable);
      if (!isLast) continue;
      usage.calls = Math.max(0, usage.calls - 1);
      return lastDegraded;
    }
    if (!data || !Array.isArray(data.choices)) {
      lastDegraded = degraded("unavailable", REASONS.unavailable);
      if (!isLast) continue;
      usage.calls = Math.max(0, usage.calls - 1);
      return lastDegraded;
    }
    // Only the fields a chat client reads. Nothing else from upstream is passed on.
    const out = { id: data.id, object: data.object, created: data.created, model: data.model, choices: data.choices, usage: data.usage };
    if (wantsStream) {
      return { status: 200, state: "live", contentType: "text/event-stream; charset=utf-8", body: jsonCompletionToSse(out) };
    }
    return { status: 200, state: "live", body: out };
  }
  usage.calls = Math.max(0, usage.calls - 1);
  return lastDegraded;
}

/**
 * @param {string} state
 * @param {string} reason
 */
function degraded(state, reason) {
  return { status: 503, state, body: { ok: false, state, mode: "deterministic", reason } };
}

/**
 * Read a request body, with a size limit.
 * @param {any} req
 * @returns {Promise<string>}
 */
async function readBody(req) {
  /** @type {Buffer[]} */
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    bytes += buf.byteLength;
    if (bytes > MAX_BODY_CHARS) throw new RangeError("too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * True when an Origin header is absent (same-origin/non-browser) or matches the Host header.
 * @param {any} req
 */
function isSameOriginPost(req) {
  const origin = req.headers?.origin || req.headers?.Origin;
  if (!origin) return true;
  const host = req.headers?.host || req.headers?.Host;
  if (!host) return false;
  try { return new URL(String(origin)).host === String(host); } catch { return false; }
}

/**
 * The Vercel-style function. Routes by the path after /api/llm.
 * @param {any} req
 * @param {any} res
 */
export default async function handler(req, res) {
  const send = (/** @type {number} */ status, /** @type {unknown} */ body, contentType = "application/json; charset=utf-8") => {
    res.statusCode = status;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "no-store");
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const url = new URL(req.url || "/", "https://hub.invalid");
  // The Vercel rewrite in vercel.json sends /api/llm/<route> here as /api/llm?route=<route>.
  const route = url.searchParams.get("route");
  const path = route !== null ? `/api/llm/${route}` : url.pathname;
  const env = /** @type {Record<string, string | undefined>} */ (process.env);
  if (path === "/api/llm/status") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(""); }
    if (req.method !== "GET") return send(405, { ok: false, reason: "GET only" });
    // The state holds no secret, and a landing page on another origin reads it.
    const s = proxyState(env);
    return send(200, { state: s.state, mode: s.mode, reason: s.reason, model: s.model, provider: s.provider });
  }
  if (path === "/api/llm/chat/completions") {
    if (req.method !== "POST") return send(405, { ok: false, reason: "POST only" });
    if (!isSameOriginPost(req)) return send(403, { ok: false, reason: "Cross-origin requests are not allowed." });
    const ct = String(req.headers?.["content-type"] || req.headers?.["Content-Type"] || "");
    if (ct && !ct.toLowerCase().includes("application/json")) {
      return send(415, { ok: false, reason: "Content-Type must be application/json." });
    }
    let body;
    try {
      const text = await readBody(req);
      body = JSON.parse(text);
    } catch (error) {
      const tooLarge = error instanceof RangeError;
      return send(tooLarge ? 413 : 400, { ok: false, reason: tooLarge ? "The request is too large." : "The request is not JSON." });
    }
    const answer = await answerChat({ env, body });
    if (answer.status === 503 && answer.body && typeof answer.body === "object" && "reason" in answer.body) {
      // runtime/llm.js displays plain-text refusals directly on publisher-funded routers.
      return send(503, String(answer.body.reason), "text/plain; charset=utf-8");
    }
    if (answer.contentType) {
      return send(answer.status, answer.body, answer.contentType);
    }
    return send(answer.status, answer.body);
  }
  return send(404, { ok: false, reason: "Not found" });
}
