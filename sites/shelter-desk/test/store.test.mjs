// The DEMO store: Upstash Redis over REST when both env vars are set, and a flagged in-memory
// fallback when either is missing. The Upstash side is a fake endpoint that implements the three
// commands the store uses, so the test checks what would be sent, the expiry set on each key, and
// how a failure is reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, HOLD_MS, REPORT_MS, STORAGE_MEMORY, STORAGE_UPSTASH } from "../server/store.js";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const TOKEN = "test-token-not-real";
const URL_BASE = "https://fake-upstash.invalid";
const UPSTASH_ENV = { UPSTASH_REDIS_REST_URL: URL_BASE, UPSTASH_REDIS_REST_TOKEN: TOKEN };

/**
 * A fake Upstash REST endpoint. It keeps sorted sets with their TTLs, and records each request.
 * @param {{status?: number}} [opt]
 */
function fakeUpstash(opt = {}) {
  /** @type {Map<string, {score: number, member: string}[]>} */
  const sets = new Map();
  /** @type {Map<string, number>} */
  const ttl = new Map();
  /** @type {{url: string, auth: string | null, commands: any[][]}[]} */
  const requests = [];
  /** @type {typeof fetch} */
  const fetchImpl = async (url, init) => {
    const auth = new Headers(init?.headers).get("authorization");
    const commands = JSON.parse(String(init?.body));
    requests.push({ url: String(url), auth, commands });
    if (opt.status) return new Response("nope", { status: opt.status });
    if (auth !== `Bearer ${TOKEN}`) return new Response("denied", { status: 401 });
    const out = commands.map(([name, key, ...args]) => {
      if (name === "ZREMRANGEBYSCORE") {
        const [, max] = args;
        const limit = max === "-inf" ? -Infinity : max === "+inf" ? Infinity : Number(max);
        sets.set(key, (sets.get(key) || []).filter((e) => e.score > limit));
        return { result: 0 };
      }
      if (name === "ZADD") {
        const [score, member] = args;
        const list = sets.get(key) || [];
        list.push({ score: Number(score), member: String(member) });
        sets.set(key, list);
        return { result: 1 };
      }
      if (name === "ZREMRANGEBYRANK") {
        return { result: 0 };
      }
      if (name === "EXPIRE") {
        ttl.set(key, Number(args[0]));
        return { result: 1 };
      }
      if (name === "ZRANGEBYSCORE") {
        const [min, max] = args;
        const lower = String(min).startsWith("(") ? { value: Number(String(min).slice(1)), exclusive: true } : { value: Number(min), exclusive: false };
        const upper = max === "+inf" ? Infinity : Number(max);
        const hits = (sets.get(key) || []).filter((e) => (lower.exclusive ? e.score > lower.value : e.score >= lower.value) && e.score <= upper);
        return { result: hits.map((e) => e.member) };
      }
      return { error: `unknown command ${name}` };
    });
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetchImpl, requests, ttl, sets };
}

test("store: with both Upstash variables set, holds and reports go to Redis with a key expiry of their window", async () => {
  const fake = fakeUpstash();
  const store = createStore({ env: UPSTASH_ENV, fetchImpl: fake.fetchImpl, now: () => NOW });
  assert.equal(store.kind, STORAGE_UPSTASH);
  assert.equal(store.warning, null);
  await store.addHold({ id: "h1", shelterId: "s-1", partySize: 3, createdAt: NOW, expiresAt: NOW + HOLD_MS });
  await store.addReport({ id: "r1", shelterId: "s-1", reportType: "power_out", at: NOW, expiresAt: NOW + REPORT_MS });
  assert.equal(fake.ttl.get("lantern:demo:holds:s-1"), HOLD_MS / 1000, "a hold key expires after 2 hours");
  assert.equal(fake.ttl.get("lantern:demo:reports:s-1"), REPORT_MS / 1000, "a report key expires after 6 hours");
  for (const r of fake.requests) {
    assert.equal(r.url, `${URL_BASE}/pipeline`);
    assert.equal(r.auth, `Bearer ${TOKEN}`);
  }
});

test("store: readDemo returns only live records, in one request for all shelters", async () => {
  const fake = fakeUpstash();
  const store = createStore({ env: UPSTASH_ENV, fetchImpl: fake.fetchImpl, now: () => NOW });
  await store.addHold({ id: "live", shelterId: "s-1", partySize: 2, createdAt: NOW, expiresAt: NOW + HOLD_MS });
  await store.addHold({ id: "gone", shelterId: "s-1", partySize: 9, createdAt: 0, expiresAt: NOW - 1 });
  await store.addReport({ id: "r-live", shelterId: "s-2", reportType: "road_blocked", at: NOW, expiresAt: NOW + REPORT_MS });
  const before = fake.requests.length;
  const read = await store.readDemo(["s-1", "s-2", "s-3"], NOW);
  assert.equal(fake.requests.length - before, 1, "one pipeline request for three shelters");
  assert.deepEqual(read.get("s-1").holds.map((h) => h.id), ["live"], "an expired hold is not returned");
  assert.deepEqual(read.get("s-2").reports.map((r) => r.id), ["r-live"]);
  assert.deepEqual(read.get("s-3"), { holds: [], reports: [] });
});

test("store: a member that does not parse is dropped, not guessed at", async () => {
  const fake = fakeUpstash();
  const store = createStore({ env: UPSTASH_ENV, fetchImpl: fake.fetchImpl, now: () => NOW });
  fake.sets.set("lantern:demo:holds:s-9", [{ score: NOW + HOLD_MS, member: "{not json" }, { score: NOW + HOLD_MS, member: JSON.stringify({ id: "ok", shelterId: "s-9", partySize: 1, expiresAt: NOW + HOLD_MS }) }]);
  const read = await store.readDemo(["s-9"], NOW);
  assert.deepEqual(read.get("s-9").holds.map((h) => h.id), ["ok"]);
});

test("store: when Redis refuses or cannot be reached, reads and writes throw, so nothing is reported as recorded", async () => {
  const refusing = createStore({ env: UPSTASH_ENV, fetchImpl: fakeUpstash({ status: 503 }).fetchImpl });
  await assert.rejects(refusing.addHold({ id: "x", shelterId: "s-1", partySize: 1, createdAt: NOW, expiresAt: NOW + HOLD_MS }), /answered 503/);
  await assert.rejects(refusing.readDemo(["s-1"], NOW), /answered 503/);
  const wrongToken = createStore({ env: { UPSTASH_REDIS_REST_URL: URL_BASE, UPSTASH_REDIS_REST_TOKEN: "other" }, fetchImpl: fakeUpstash().fetchImpl });
  await assert.rejects(wrongToken.readDemo(["s-1"], NOW), /answered in an unexpected form|answered/);
});

test("store: a missing Upstash variable means the in-memory fallback, flagged as such", async () => {
  for (const env of [{}, { UPSTASH_REDIS_REST_URL: URL_BASE }, { UPSTASH_REDIS_REST_TOKEN: TOKEN }, { UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: TOKEN }]) {
    const fake = fakeUpstash();
    const store = createStore({ env, fetchImpl: fake.fetchImpl });
    assert.equal(store.kind, STORAGE_MEMORY);
    assert.match(store.warning, /Upstash is not configured/);
    assert.match(store.warning, /lost when it restarts/);
    await store.addHold({ id: "m1", shelterId: "s-1", partySize: 2, createdAt: NOW, expiresAt: NOW + HOLD_MS });
    const read = await store.readDemo(["s-1"], NOW);
    assert.equal(read.get("s-1").holds.length, 1, "the fallback still keeps the record for this instance");
    assert.equal(fake.requests.length, 0, "no network call without the variables");
  }
});

test("store: the memory fallback drops expired records on read", async () => {
  const store = createStore({ env: {} });
  await store.addReport({ id: "old", shelterId: "s-1", reportType: "power_out", at: 0, expiresAt: NOW - 1 });
  assert.deepEqual((await store.readDemo(["s-1"], NOW)).get("s-1").reports, []);
});

test("store: accepts Vercel Marketplace KV_REST_API_* env vars", async () => {
  const fake = fakeUpstash();
  const store = createStore({ env: { KV_REST_API_URL: URL_BASE, KV_REST_API_TOKEN: TOKEN }, fetchImpl: fake.fetchImpl, now: () => NOW });
  assert.equal(store.kind, STORAGE_UPSTASH);
  assert.equal(store.warning, null);
  await store.addHold({ id: "kv1", shelterId: "s-1", partySize: 1, createdAt: NOW, expiresAt: NOW + HOLD_MS });
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.requests[0].url, `${URL_BASE}/pipeline`);
});
