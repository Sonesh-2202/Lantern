// The demo model proxy: every state, what reaches Otari, and what the visitor sees.
// No network: the upstream is a fake fetch. Run with: node --test "sites/hub/test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerChat, cleanRequest, proxyState, resetUsage, stateForUpstream } from "../api/llm.js";

const KEY = "otk_v1_TESTFAKEKEYNOTREAL0123456789";
const LIVE_ENV = { OTARI_API_KEY: KEY, OTARI_BASE_URL: "https://api.otari.ai/api/v1", OTARI_MODEL: "alibaba/qwen3.8-flash" };
const BEFORE_EXPIRY = Date.parse("2027-01-09T12:00:00Z");
const AFTER_EXPIRY = Date.parse("2027-01-11T12:00:00Z");
const CHAT = { messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Which alerts apply?" }] };
const OK_UPSTREAM = { id: "x1", object: "chat.completion", created: 1, model: "alibaba/qwen3.8-flash", choices: [{ index: 0, message: { role: "assistant", content: "None listed." }, finish_reason: "stop" }], usage: { total_tokens: 9 }, system_fingerprint: "should-not-pass" };

/**
 * A fake upstream that records each call and answers with a status and body.
 * @param {number} status
 * @param {unknown} body
 */
function upstream(status, body = OK_UPSTREAM) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

test("proxy: live state only with a key, the model is on, and the credit date has not passed", () => {
  resetUsage();
  assert.equal(proxyState(LIVE_ENV, BEFORE_EXPIRY).state, "live");
  assert.equal(proxyState(LIVE_ENV, BEFORE_EXPIRY).mode, "demo_proxy");
  assert.equal(proxyState({ ...LIVE_ENV, OTARI_API_KEY: "" }, BEFORE_EXPIRY).state, "unavailable");
  assert.equal(proxyState({ ...LIVE_ENV, OTARI_CREDITS_EXPIRE: "2027-01-10T23:59:59Z" }, AFTER_EXPIRY).state, "expired");
  assert.equal(proxyState({ ...LIVE_ENV, LLM_PROXY_DISABLED: "1" }, BEFORE_EXPIRY).state, "disabled");
});

test("proxy: every degraded state names deterministic mode and a plain reason", () => {
  resetUsage();
  for (const env of [{}, { ...LIVE_ENV, LLM_PROXY_DISABLED: "1" }, { ...LIVE_ENV, OTARI_CREDITS_EXPIRE: "2027-01-10T23:59:59Z" }]) {
    const s = proxyState(env, AFTER_EXPIRY);
    assert.notEqual(s.state, "live");
    assert.equal(s.mode, "deterministic");
    assert.ok(s.reason.length > 10);
  }
});

test("proxy: a degraded state answers without calling Otari", async () => {
  resetUsage();
  const { calls, fetchImpl } = upstream(200);
  const answer = await answerChat({ env: {}, body: CHAT, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(answer.status, 503);
  assert.equal(answer.body.state, "unavailable");
  assert.equal(answer.body.mode, "deterministic");
  assert.equal(calls.length, 0, "no upstream call when no key is set");
});

test("proxy: expired credits refuse without calling Otari, and say so", async () => {
  resetUsage();
  const { calls, fetchImpl } = upstream(200);
  const answer = await answerChat({ env: { ...LIVE_ENV, OTARI_CREDITS_EXPIRE: "2027-01-10T23:59:59Z" }, body: CHAT, now: AFTER_EXPIRY, fetchImpl });
  assert.equal(answer.body.state, "expired");
  assert.equal(calls.length, 0);
});

test("proxy: a live answer is forwarded with the server's key, the fixed model and a token cap", async () => {
  resetUsage();
  const { calls, fetchImpl } = upstream(200);
  const answer = await answerChat({ env: { ...LIVE_ENV, OTARI_MODEL: "" }, body: { ...CHAT, model: "gpt-9", response_format: { type: "json_object" } }, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.state, undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.otari.ai/api/v1/chat/completions");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.model, "alibaba/qwen3.8-flash", "the client cannot choose the model");
  assert.equal(sent.max_tokens, 1024, "Otari's qwen models need max_tokens");
  assert.equal("response_format" in sent, false, "unsupported parameters are dropped");
  assert.equal("system_fingerprint" in answer.body, false, "only chat fields come back");
});

test("proxy: no key, a key the server never returns, and no upstream error text reaches the page", async () => {
  resetUsage();
  const { fetchImpl } = upstream(200);
  const live = await answerChat({ env: LIVE_ENV, body: CHAT, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(JSON.stringify(live.body).includes(KEY), false);
  const leaky = upstream(500, `boom with ${KEY} inside`);
  const failed = await answerChat({ env: LIVE_ENV, body: CHAT, now: BEFORE_EXPIRY, fetchImpl: leaky.fetchImpl });
  assert.equal(failed.body.state, "unavailable");
  assert.equal(JSON.stringify(failed.body).includes(KEY), false);
  assert.equal(JSON.stringify(failed.body).includes("boom"), false);
});

test("proxy: Otari's status decides expired, budget and unavailable", async () => {
  resetUsage();
  assert.equal(stateForUpstream(402, "", false), "budget_refused");
  assert.equal(stateForUpstream(401, "key expired", false), "expired");
  assert.equal(stateForUpstream(401, "invalid key", false), "unavailable");
  assert.equal(stateForUpstream(401, "invalid key", true), "expired");
  assert.equal(stateForUpstream(429, "", false), "unavailable");
  assert.equal(stateForUpstream(503, "", false), "unavailable");
  const out = await answerChat({ env: LIVE_ENV, body: CHAT, now: BEFORE_EXPIRY, fetchImpl: upstream(402, "out of credit").fetchImpl });
  assert.equal(out.body.state, "budget_refused");
  assert.equal(out.status, 503);
});

test("proxy: a timeout or a network failure is unavailable, not a crash", async () => {
  resetUsage();
  const fetchImpl = async () => { throw new Error("socket hang up"); };
  const out = await answerChat({ env: LIVE_ENV, body: CHAT, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(out.body.state, "unavailable");
  assert.equal(out.body.mode, "deterministic");
});

test("proxy: the instance's own call budget refuses once used up", async () => {
  resetUsage();
  const env = { ...LIVE_ENV, LLM_PROXY_MAX_CALLS: "2" };
  const { calls, fetchImpl } = upstream(200);
  assert.equal((await answerChat({ env, body: CHAT, now: BEFORE_EXPIRY, fetchImpl })).status, 200);
  assert.equal((await answerChat({ env, body: CHAT, now: BEFORE_EXPIRY, fetchImpl })).status, 200);
  const third = await answerChat({ env, body: CHAT, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(third.body.state, "budget_refused");
  assert.equal(calls.length, 2, "the refused call never reaches Otari");
  resetUsage();
});

test("proxy: request cleaning bounds messages, drops unknown fields and keeps tool messages", () => {
  assert.equal(cleanRequest(null).ok, false);
  assert.equal(cleanRequest({ messages: [] }).ok, false);
  assert.equal(cleanRequest({ messages: [{ role: "root", content: "x" }] }).ok, false);
  assert.equal(cleanRequest({ messages: [{ role: "user", content: "x".repeat(9000) }] }).ok, false);
  const ok = cleanRequest({ messages: [{ role: "tool", name: "get_alerts", content: "{}", tool_call_id: "c1" }], tools: [{ type: "function", function: { name: "f" } }, { type: "x" }], tool_choice: "required", stream: true });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.request.stream, true);
    assert.equal(ok.request.tools.length, 1);
    assert.equal(ok.request.tool_choice, "required");
    assert.equal(ok.request.messages[0].name, "get_alerts");
  }
});

test("proxy: stream:true returns SSE frames compatible with runtime/llm.js", async () => {
  resetUsage();
  const { fetchImpl } = upstream(200);
  const answer = await answerChat({ env: LIVE_ENV, body: { ...CHAT, stream: true }, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(answer.status, 200);
  assert.equal(answer.contentType, "text/event-stream; charset=utf-8");
  assert.match(String(answer.body), /^data: \{.*"delta":\{.*"content":"None listed\."/s);
  assert.match(String(answer.body), /data: \[DONE\]/);
});

test("proxy: invalid expiry and max calls fail closed; failed upstream does not burn budget", async () => {
  resetUsage();
  assert.equal(proxyState({ ...LIVE_ENV, OTARI_CREDITS_EXPIRE: "not-a-date" }, BEFORE_EXPIRY).state, "expired");
  assert.equal(proxyState({ ...LIVE_ENV, LLM_PROXY_MAX_CALLS: "-1" }, BEFORE_EXPIRY).state, "budget_refused");
  const env = { ...LIVE_ENV, LLM_PROXY_MAX_CALLS: "1" };
  await answerChat({ env, body: CHAT, now: BEFORE_EXPIRY, fetchImpl: upstream(500, "err").fetchImpl });
  assert.equal(proxyState(env, BEFORE_EXPIRY).state, "live");
  resetUsage();
});

test("proxy: exact route matching, OPTIONS preflight, CSRF checks, and text/plain 503 refusals", async () => {
  resetUsage();
  const { default: handler } = await import("../api/llm.js");
  const spoof = fakeResponse();
  await handler({ method: "GET", url: "/api/llm/evil/status" }, spoof);
  assert.equal(spoof.statusCode, 404);
  const opt = fakeResponse();
  await handler({ method: "OPTIONS", url: "/api/llm/status" }, opt);
  assert.equal(opt.statusCode, 204);
  assert.equal(opt.headers["access-control-allow-origin"], "*");
  const csrf = fakeResponse();
  await handler({ method: "POST", url: "/api/llm/chat/completions", headers: { host: "hub.example", origin: "https://evil.example", "content-type": "application/json" } }, csrf);
  assert.equal(csrf.statusCode, 403);
  const ct = fakeResponse();
  await handler({ method: "POST", url: "/api/llm/chat/completions", headers: { "content-type": "text/plain" } }, ct);
  assert.equal(ct.statusCode, 415);
  const degradedRes = fakeResponse();
  delete process.env.OTARI_API_KEY;
  await handler({ method: "POST", url: "/api/llm/chat/completions", headers: { "content-type": "application/json" }, [Symbol.asyncIterator]: async function* () { yield JSON.stringify(CHAT); } }, degradedRes);
  assert.equal(degradedRes.statusCode, 503);
  assert.match(degradedRes.headers["content-type"], /^text\/plain/);
});

test("proxy: the state flag comes out of the status route without the key", async () => {
  resetUsage();
  const { default: handler } = await import("../api/llm.js");
  const res = fakeResponse();
  process.env.OTARI_API_KEY = KEY;
  process.env.LLM_PROXY_DISABLED = "0";
  await handler({ method: "GET", url: "/api/llm/status" }, res);
  delete process.env.OTARI_API_KEY;
  delete process.env.LLM_PROXY_DISABLED;
  assert.equal(res.statusCode, 200);
  assert.equal(res.text.includes(KEY), false);
  assert.match(res.text, /"state":"(live|unavailable)"/);
  assert.equal(res.headers["access-control-allow-origin"], "*", "a landing page on another origin can read the state");
});

test("proxy: the Vercel rewrite form (/api/llm?route=...) reaches the same routes", async () => {
  resetUsage();
  const { default: handler } = await import("../api/llm.js");
  const res = fakeResponse();
  await handler({ method: "GET", url: "/api/llm?route=status" }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.text, /"state":/);
  const get = fakeResponse();
  await handler({ method: "GET", url: "/api/llm?route=chat/completions" }, get);
  assert.equal(get.statusCode, 405, "the rewritten chat route still refuses GET");
  const unknown = fakeResponse();
  await handler({ method: "GET", url: "/api/llm?route=nothing" }, unknown);
  assert.equal(unknown.statusCode, 404);
});

test("proxy: wrong method and a body that is not JSON are refused", async () => {
  const { default: handler } = await import("../api/llm.js");
  const get = fakeResponse();
  await handler({ method: "GET", url: "/api/llm/chat/completions" }, get);
  assert.equal(get.statusCode, 405);
  const bad = fakeResponse();
  await handler({ method: "POST", url: "/api/llm/chat/completions", [Symbol.asyncIterator]: async function* () { yield "not json"; } }, bad);
  assert.equal(bad.statusCode, 400);
});

test("proxy: fails closed with 503 deterministic mode in production when Upstash is missing", async () => {
  resetUsage();
  const { calls, fetchImpl } = upstream(200);
  const prodNoUpstash = { ...LIVE_ENV, LANTERN_ENV: "production" };
  const s = proxyState(prodNoUpstash, BEFORE_EXPIRY);
  assert.equal(s.state, "unavailable");
  assert.equal(s.mode, "deterministic");
  assert.match(s.reason, /budget store/i);

  const partial = proxyState({ ...prodNoUpstash, UPSTASH_REDIS_REST_URL: "https://redis.example.test" }, BEFORE_EXPIRY);
  assert.equal(partial.state, "unavailable");
  assert.equal(partial.mode, "deterministic");

  const refused = await answerChat({ env: prodNoUpstash, body: CHAT, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(refused.status, 503);
  assert.equal(refused.body.mode, "deterministic");
  assert.equal(calls.length, 0, "must not call Otari without Upstash in production");

  const prodWithUpstash = {
    ...prodNoUpstash,
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
  };
  assert.equal(proxyState(prodWithUpstash, BEFORE_EXPIRY).state, "live");

  const { default: handler } = await import("../api/llm.js");
  const prevEnv = {
    LANTERN_ENV: process.env.LANTERN_ENV,
    OTARI_API_KEY: process.env.OTARI_API_KEY,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  };
  process.env.LANTERN_ENV = "production";
  process.env.OTARI_API_KEY = KEY;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    const res = fakeResponse();
    await handler({ method: "POST", url: "/api/llm/chat/completions", headers: { "content-type": "application/json" }, [Symbol.asyncIterator]: async function* () { yield JSON.stringify(CHAT); } }, res);
    assert.equal(res.statusCode, 503);
    assert.match(res.headers["content-type"], /^text\/plain/);
    assert.match(res.text, /budget store/i);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("proxy: Nebius Token Factory uses DeepSeek V4.1 Flash with GLM-5.3-Flash fallback", async () => {
  resetUsage();
  const nebiusKey = "nb_TESTFAKEKEYNOTREAL0123456789";
  const nebiusEnv = { NEBIUS_API_KEY: nebiusKey };
  const s = proxyState(nebiusEnv, BEFORE_EXPIRY);
  assert.equal(s.state, "live");
  assert.equal(s.provider, "nebius");
  assert.equal(s.model, "deepseek-ai/DeepSeek-V4.1-Flash-1017");

  const { calls, fetchImpl } = upstream(200);
  const answer = await answerChat({ env: { ...nebiusEnv, OTARI_API_KEY: KEY, LLM_PROVIDER: "nebius" }, body: { ...CHAT, model: "evil-model" }, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(answer.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.tokenfactory.nebius.com/v1/chat/completions");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${nebiusKey}`);
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.model, "deepseek-ai/DeepSeek-V4.1-Flash-1017");

  // Falls back to GLM-5.3-Flash when the primary Nebius model returns 503.
  const fbCalls = [];
  const fbFetch = async (url, init) => {
    fbCalls.push(JSON.parse(init.body).model);
    if (fbCalls.length === 1) return new Response("busy", { status: 503 });
    return new Response(JSON.stringify(OK_UPSTREAM), { status: 200, headers: { "content-type": "application/json" } });
  };
  const fbAnswer = await answerChat({ env: nebiusEnv, body: CHAT, now: BEFORE_EXPIRY, fetchImpl: fbFetch });
  assert.equal(fbAnswer.status, 200);
  assert.deepEqual(fbCalls, ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "zai-org/GLM-5.3-Flash"]);

  const expired = proxyState({ ...nebiusEnv, NEBIUS_CREDITS_EXPIRE: "2027-01-10T23:59:59Z" }, AFTER_EXPIRY);
  assert.equal(expired.state, "expired");
  assert.equal(expired.provider, "nebius");
  resetUsage();
});

test("proxy: enforces shared Redis/KV budget counter and validates upstream base URL", async () => {
  resetUsage();
  assert.equal(proxyState({ ...LIVE_ENV, OTARI_BASE_URL: "http://evil.example/api/v1" }, BEFORE_EXPIRY).state, "unavailable");
  assert.equal(proxyState({ ...LIVE_ENV, OTARI_BASE_URL: "not-a-url" }, BEFORE_EXPIRY).state, "unavailable");
  assert.equal(proxyState({ ...LIVE_ENV, VERCEL_ENV: "preview" }, BEFORE_EXPIRY).state, "unavailable");

  let count = 0;
  let upstreamCalls = 0;
  const redisEnv = {
    ...LIVE_ENV,
    LANTERN_ENV: "production",
    KV_REST_API_URL: "https://kv.example.test",
    KV_REST_API_TOKEN: "kv-tok",
    LLM_PROXY_MAX_CALLS: "2",
  };
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith("https://kv.example.test/pipeline")) {
      const cmds = JSON.parse(String(init.body));
      const results = cmds.map(([cmd, , , , limitRaw]) => {
        if (cmd === "EVAL") {
          const limit = Number(limitRaw);
          if (count >= limit) return { result: -1 };
          count += 1;
          return { result: count };
        }
        if (cmd === "GET") return { result: String(count) };
        return { error: "unexpected" };
      });
      return new Response(JSON.stringify(results), { status: 200, headers: { "content-type": "application/json" } });
    }
    upstreamCalls += 1;
    return new Response(JSON.stringify(OK_UPSTREAM), { status: 200, headers: { "content-type": "application/json" } });
  };
  assert.equal((await answerChat({ env: redisEnv, body: CHAT, now: BEFORE_EXPIRY, fetchImpl })).status, 200);
  assert.equal((await answerChat({ env: redisEnv, body: CHAT, now: BEFORE_EXPIRY, fetchImpl })).status, 200);
  const capped = await answerChat({ env: redisEnv, body: CHAT, now: BEFORE_EXPIRY, fetchImpl });
  assert.equal(capped.status, 503);
  assert.equal(capped.body.state, "budget_refused");
  assert.equal(upstreamCalls, 2);
  assert.equal(count, 2);

  const { proxyStateLive } = await import("../api/llm.js");
  const liveStatus = await proxyStateLive(redisEnv, BEFORE_EXPIRY, fetchImpl);
  assert.equal(liveStatus.state, "budget_refused");
  assert.equal(liveStatus.mode, "deterministic");
});

/** A minimal response object for the handler. */
function fakeResponse() {
  return {
    statusCode: 200, headers: {}, text: "",
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body) { this.text = body; },
  };
}
