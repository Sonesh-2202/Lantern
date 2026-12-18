#!/usr/bin/env node
// One real-model smoke test through Otari, using only the hub's sanitised model context.
//
//   node tests/hub/otari_smoke.mjs            one real call through the proxy (needs OTARI_API_KEY in .env)
//   node tests/hub/otari_smoke.mjs --dry-run  build the context and check it; no call, no key needed
//
// The context is what a model would receive from the hub: triage terms, plan codes and the
// sentences that left the device (tests/hub/harness.mjs supplies the desk answers, recorded). The
// household's canary values must not appear in it; the script refuses to call the model if one does.
// It makes at most one model call. Exit 0 pass, 1 check failed, 2 not run (no key, or the proxy is not live).
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { answerChat, proxyState } from "../../sites/hub/api/llm.js";
import { CANARIES, FLOOD_POWER, makeSession, recordedTransport } from "./harness.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const dryRun = process.argv.includes("--dry-run");

if (existsSync(path.join(ROOT, ".env")) && typeof process.loadEnvFile === "function") process.loadEnvFile(path.join(ROOT, ".env"));

// The context, built the way the hub builds it. No network: the desks answer from recorded data.
const { session } = makeSession({ transport: recordedTransport() });
await session.firstPlan(FLOOD_POWER);
const context = session.modelContext();
const contextText = JSON.stringify(context);
const leaked = CANARIES.filter((c) => contextText.includes(c));
console.log("model context (what the hub's model would receive):");
console.log(contextText);
console.log(`canary values in the context: ${leaked.length === 0 ? "0" : leaked.join(", ")}`);
if (leaked.length) {
  console.log("FAIL: a canary value is in the model context, so nothing was sent.");
  process.exitCode = 1;
} else if (dryRun) {
  console.log("dry run: no model call was made.");
} else {
  const env = process.env;
  const state = proxyState(env);
  if (!env.OTARI_API_KEY) {
    console.log("NOT RUN: OTARI_API_KEY is not set (.env is read from the repo root). No model call was made.");
    process.exitCode = 2;
  } else if (state.state !== "live") {
    console.log(`NOT RUN: the proxy is ${state.state} (${state.reason}). No model call was made.`);
    process.exitCode = 2;
  } else {
    const messages = [
      { role: "system", content: "You summarise a household's emergency plan context. Reply in at most three short sentences. Use only the facts given." },
      { role: "user", content: `Context: ${contextText}` },
    ];
    const started = Date.now();
    const answer = await answerChat({ env, body: { messages } });
    const latencyMs = Date.now() - started;
    const agentCalls = 1;
    if (answer.status !== 200) {
      console.log(`FAIL: the proxy answered ${answer.status} (state ${answer.body.state}). ${answer.body.reason}`);
      process.exitCode = 1;
    } else {
      const reply = answer.body.choices?.[0]?.message?.content || "";
      const usage = answer.body.usage || {};
      console.log(`reply: ${String(reply).slice(0, 400)}`);
      console.log(`agent calls to the model: ${agentCalls}`);
      console.log(`latency: ${latencyMs} ms`);
      console.log(`tokens: prompt ${usage.prompt_tokens ?? "?"}, completion ${usage.completion_tokens ?? "?"}, total ${usage.total_tokens ?? "?"}`);
      console.log("cost: not in the API response. Read it from the Otari usage page for this call.");
      process.exitCode = 0;
    }
  }
}
