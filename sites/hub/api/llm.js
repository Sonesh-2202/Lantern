// The demo model proxy (Phase 5). Otari only: no second provider.
//
//   POST /api/llm/chat/completions   OpenAI-compatible chat request, forwarded to Otari
//   GET  /api/llm/status             the state flag the page shows
//
// The proxy is publisher-funded: the visitor sends no key, and the Otari key is read from the
// server environment (OTARI_API_KEY). When the model cannot answer, the proxy never fails
// silently and never returns Otari's error text. It answers 503 with a state, and the page
// switches to deterministic mode and shows that state.
//
// States: live | disabled | expired | budget_refused | unavailable.
//   disabled       LLM_PROXY_DISABLED=1 (the kill switch)
//   expired        OTARI_CREDITS_EXPIRE has passed, or Otari says the key has expired
//   budget_refused LLM_PROXY_MAX_CALLS calls were made by this instance, or Otari says it is out of credit (402)
//   unavailable    no key, the key is refused, Otari is busy or down, or the request timed out

export const STATES = Object.freeze(["live", "disabled", "expired", "budget_refused", "unavailable"]);

const DEFAULT_MODEL = "alibaba/qwen3.8-flash";
const DEFAULT_BASE = "https://api.otari.ai/api/v1";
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
});

/** Calls made by this instance, for the budget refusal. Each instance keeps its own count. */
const usage = { calls: 0 };

/** Start the count again. For tests only. */
export function resetUsage() {
  usage.calls = 0;
}

/**
 * The state the proxy is in right now, from configuration and this instance's count.
 * Does not call the model, so the status page costs nothing.
 *
 * :param env: The environment (process.env in production).
 * :param now: The current time in ms.
 * :return: {state, mode, reason, model}; mode is demo_proxy only when live.
 */
export function proxyState(env, now = Date.now()) {
  const model = env.OTARI_MODEL || DEFAULT_MODEL;
  const pick = (state) => ({ state, mode: state === "live" ? "demo_proxy" : "deterministic", reason: REASONS[state], model });
  if (env.LLM_PROXY_DISABLED === "1") return pick("disabled");
  const expires = env.OTARI_CREDITS_EXPIRE ? Date.parse(env.OTARI_CREDITS_EXPIRE) : NaN;
  if (Number.isFinite(expires) && now >= expires) return pick("expired");
  if (usage.calls >= maxCalls(env)) return pick("budget_refused");
  if (!env.OTARI_API_KEY) return pick("unavailable");
  return pick("live");
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {number}
 */
function maxCalls(env) {
  const n = Number(env.LLM_PROXY_MAX_CALLS);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MAX_CALLS;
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
  return { ok: true, request };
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
  const cleaned = cleanRequest(body);
  if (!cleaned.ok) return { status: 400, state: "live", body: { ok: false, reason: cleaned.reason } };
  usage.calls += 1;
  const base = (env.OTARI_BASE_URL || DEFAULT_BASE).replace(/\/$/, "");
  const upstreamBody = { ...cleaned.request, model: state.model, max_tokens: MAX_TOKENS, temperature: 0.2 };
  let response;
  try {
    response = await fetchImpl(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${env.OTARI_API_KEY}` },
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return degraded("unavailable", REASONS.unavailable);
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    const expired = Number.isFinite(Date.parse(env.OTARI_CREDITS_EXPIRE || "")) && now >= Date.parse(env.OTARI_CREDITS_EXPIRE);
    const next = stateForUpstream(response.status, text, expired);
    return degraded(next, REASONS[next]);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    return degraded("unavailable", REASONS.unavailable);
  }
  if (!data || !Array.isArray(data.choices)) return degraded("unavailable", REASONS.unavailable);
  // Only the fields a chat client reads. Nothing else from Otari is passed on.
  const out = { id: data.id, object: data.object, created: data.created, model: data.model, choices: data.choices, usage: data.usage };
  return { status: 200, state: "live", body: out };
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
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY_CHARS) throw new RangeError("too large");
  }
  return text;
}

/**
 * The Vercel-style function. Routes by the path after /api/llm.
 * @param {any} req
 * @param {any} res
 */
export default async function handler(req, res) {
  const send = (/** @type {number} */ status, /** @type {unknown} */ body) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(body));
  };
  const url = new URL(req.url || "/", "https://hub.invalid");
  // The Vercel rewrite in vercel.json sends /api/llm/<route> here as /api/llm?route=<route>.
  const route = url.searchParams.get("route");
  const path = route !== null ? `/api/llm/${route}` : url.pathname;
  const env = /** @type {Record<string, string | undefined>} */ (process.env);
  if (path.endsWith("/status")) {
    if (req.method !== "GET") return send(405, { ok: false, reason: "GET only" });
    // The state holds no secret, and a landing page on another origin reads it.
    res.setHeader("Access-Control-Allow-Origin", "*");
    const s = proxyState(env);
    return send(200, { state: s.state, mode: s.mode, reason: s.reason, model: s.model });
  }
  if (path.endsWith("/chat/completions")) {
    if (req.method !== "POST") return send(405, { ok: false, reason: "POST only" });
    let body;
    try {
      const text = await readBody(req);
      body = JSON.parse(text);
    } catch (error) {
      const tooLarge = error instanceof RangeError;
      return send(tooLarge ? 413 : 400, { ok: false, reason: tooLarge ? "The request is too large." : "The request is not JSON." });
    }
    const answer = await answerChat({ env, body });
    return send(answer.status, answer.body);
  }
  return send(404, { ok: false, reason: "Not found" });
}
