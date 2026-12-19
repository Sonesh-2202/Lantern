// The desk template, offline: its four fictional Chennai shelters, the find and get reads, the two
// DEMO writes, and their refusals. Every test passes its own memory store, so no Upstash setting from
// the shell is used. Run from the repository root: node --test "sites/desk-template/test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFind, buildGet, loadData } from "../api/shelters.js";
import { buildAction } from "../api/shelter-actions.js";
import { createStore } from "../server/store.js";
import { geohashEncode, readShelterFacts } from "../lib/index.js";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const data = loadData();
const CHENNAI = geohashEncode(13.08271, 80.27073, 5);
const memory = () => createStore({ env: {} });

/** @param {{status: number, body: any}} answer */
function factsOf(answer) {
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const read = readShelterFacts(JSON.parse(JSON.stringify(answer.body)));
  if (!read.ok) throw new Error(read.problems.join("; "));
  return read.facts;
}

test("data: the demo organisation's records are fictional, labelled, and inside the Chennai area", () => {
  assert.equal(data.problems.length, 0, data.problems.join("; "));
  assert.equal(data.shelters.length, 4);
  assert.deepEqual(data.areas.map((a) => a.id), ["chennai"]);
  for (const s of data.shelters) {
    assert.match(s.name, /^DEMO DATA:/);
    assert.match(s.publisher.name, /DEMO DATA/);
    assert.equal(s.source, "demo");
  }
});

test("find: the Chennai area offers its open shelters and never a closed one", async () => {
  const facts = factsOf(await buildFind({ cell: CHENNAI, q: {}, now: NOW, data, store: memory() }));
  assert.equal(facts.coverage.status, "demo");
  assert.ok(facts.matches.length >= 1);
  assert.ok(facts.matches.every((m) => m.status !== "closed"), "a closed shelter is never offered");
  assert.ok(facts.matches.every((m) => /^DEMO DATA:/.test(m.name)));
});

test("get: one shelter by id, and an unknown id is refused", async () => {
  const found = factsOf(await buildGet({ id: "demo-chennai-community-hall-adyar", now: NOW, data, store: memory() }));
  assert.equal(found.matches[0].id, "demo-chennai-community-hall-adyar");
  assert.equal((await buildGet({ id: "no-such-id", now: NOW, data, store: memory() })).status, 404);
});

test("writes: a hold takes places off the free count, and a ground report appears as a flag", async () => {
  const store = memory();
  const before = factsOf(await buildFind({ cell: CHENNAI, q: {}, now: NOW, data, store })).matches.find((m) => m.id === "demo-chennai-govt-school-ground");
  const held = await buildAction({ body: { op: "hold", shelterId: "demo-chennai-govt-school-ground", partySize: 2 }, now: NOW, data, store });
  assert.equal(held.status, 200, JSON.stringify(held.body));
  assert.equal(held.body.demo, true);
  assert.equal(held.body.storage, "memory-fallback", "the memory fallback is named in the answer");
  const after = factsOf(await buildFind({ cell: CHENNAI, q: {}, now: NOW, data, store })).matches.find((m) => m.id === "demo-chennai-govt-school-ground");
  assert.equal(before.availablePlaces - after.availablePlaces, 2, "two places are taken");
  const report = await buildAction({ body: { op: "report", shelterId: "demo-chennai-community-hall-adyar", reportType: "road_blocked" }, now: NOW, data, store });
  assert.equal(report.status, 200);
  const hall = factsOf(await buildFind({ cell: CHENNAI, q: {}, now: NOW, data, store })).matches.find((m) => m.id === "demo-chennai-community-hall-adyar");
  assert.ok(hall.flags.some((f) => f.startsWith("DEMO ground report: road blocked nearby")));
});

test("writes: bad input is refused and records nothing", async () => {
  const store = memory();
  const refuse = (body) => buildAction({ body, now: NOW, data, store });
  assert.equal((await refuse({ op: "hold", shelterId: "demo-chennai-stadium-annex", partySize: 2 })).status, 409, "a closed shelter holds nothing");
  assert.equal((await refuse({ op: "hold", shelterId: "demo-chennai-govt-school-ground", partySize: 0 })).status, 400);
  assert.equal((await refuse({ op: "report", shelterId: "demo-chennai-community-hall-adyar", reportType: "free text" })).status, 400);
  assert.equal((await refuse({ op: "delete", shelterId: "demo-chennai-community-hall-adyar" })).status, 400);
  const recorded = await store.readDemo(data.shelters.map((s) => s.id), NOW);
  for (const record of recorded.values()) assert.deepEqual([record.holds.length, record.reports.length], [0, 0]);
});

test("writes: when the DEMO store cannot be reached, a hold is refused, not reported as recorded", async () => {
  const down = createStore({ env: { UPSTASH_REDIS_REST_URL: "https://example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" }, fetchImpl: async () => new Response("no", { status: 503 }) });
  const refused = await buildAction({ body: { op: "hold", shelterId: "demo-chennai-govt-school-ground", partySize: 2 }, now: NOW, data, store: down });
  assert.equal(refused.status, 503);
  assert.match(refused.body.reason, /no hold was recorded/);
});
