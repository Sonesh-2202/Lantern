#!/usr/bin/env node
// Measured counts for one flood scenario and one cyclone drill, and what happens when the budget
// runs out. Desk answers are recorded fixtures; agent calls are counted from what the desks report.
// In deterministic mode the hub makes no model call, so the agent-call count is what the desks
// report, and the model-call count is 0 by construction.
//
//   node tests/hub/scenario_counts.mjs
import { drillSituation, TURN_BUDGET } from "../../packages/core/src/index.js";
import { NOW } from "../../packages/core/test/scenario.mjs";
import { FLOOD_POWER, makeSession, recordedTransport, drillBody } from "./harness.mjs";

/**
 * Print one table row.
 * @param {string} label
 * @param {unknown} value
 */
const row = (label, value) => console.log(`  ${label.padEnd(34)} ${value}`);

/**
 * Run one scenario and print its counts.
 * @param {string} title
 * @param {{situation: string, drill?: string | null, hazardBody?: any, agentCalls?: number}} input
 */
async function scenario(title, input) {
  console.log(`\n== ${title}`);
  const seen = /** @type {any[]} */ ([]);
  const transport = recordedTransport({ agentCalls: input.agentCalls ?? 0, hazardBody: input.hazardBody });
  const { session, log } = makeSession({
    transport,
    drill: input.drill ?? null,
    ask: async (/** @type {any} */ view) => { seen.push(view); return "allow"; },
  });
  await session.firstPlan(input.situation);
  const afterFirst = session.snapshot();
  row("triage types", afterFirst.triage.types.join(", "));
  row("first-plan desk calls", log.length);
  row("desk calls, in order", log.map((c) => c.desk).join(" -> "));
  row("deferred", afterFirst.desks.filter((d) => d.decision === "deferred").map((d) => d.desk).join(", ") || "none");
  const rc = await session.recheck();
  row("mid-crisis re-check (reserved call)", rc.ran ? `ran, hazard read: ${rc.hazardRead}` : `not run: ${rc.reason}`);
  const again = await session.recheck();
  row("a further re-check", again.ran ? "ran" : `refused: ${again.reason}`);
  const end = session.snapshot();
  row("desk calls used / limit", `${end.budget.deskCallsUsed} / ${end.budget.deskCallsLimit}`);
  row("agent calls used / limit", `${end.budget.agentCallsUsed} / ${end.budget.agentCallsLimit}`);
  row("model calls made by the hub", 0);
  row("mode", `${end.mode.mode}${end.mode.reason ? ` (asked ${end.mode.requested}: ${end.mode.reason})` : ""}`);
  row("plan first warning", end.plan.warnings[0] ? end.plan.warnings[0].code : "none");
  row("drill", end.drill ? `${end.drill.label} ${end.drill.scenario}` : "off");
  row("plan includes DEMO data", end.plan.includesDemoData);
  row("consent cards shown", seen.length);
  for (const v of seen) row(`  card: ${v.deskLabel}`, v.sentence.slice(0, 96));
  return session;
}

const cyclone = drillBody("cyclone");
const flood = await scenario("Flood with a power cut (live fixtures)", { situation: FLOOD_POWER });
console.log(`  (${flood.snapshot().receipts.length} consent receipts recorded)`);
await scenario("Cyclone drill (drill fixtures, DRILL marker)", { situation: drillSituation("cyclone"), drill: "cyclone", hazardBody: cyclone });

console.log("\n== Budget exhausted: what the hub does when a limit is reached");
{
  const { session } = makeSession({ transport: recordedTransport({ agentCalls: 10 }) });
  await session.firstPlan(FLOOD_POWER);
  const r = await session.recheck();
  row("agent calls at 10 per desk", `${session.snapshot().budget.agentCallsUsed} used`);
  row("re-check", r.ran ? "ran" : `refused: ${r.reason}`);
  row("facts not checked", session.snapshot().desks.filter((d) => d.decision === "not_called").map((d) => d.desk).join(", ") || "none");
  row("plan", "still built from the facts held; the notice names what was not checked");
}
{
  const clock = { t: NOW };
  const inner = recordedTransport();
  // Each desk call takes 95 s of the turn's time, so the second call finds the 90 s budget used up.
  const slow = { log: inner.log, send: async (/** @type {any} */ call) => { clock.t += 95_000; return inner.send(call); } };
  const { session } = makeSession({ now: () => clock.t, transport: slow });
  await session.firstPlan(FLOOD_POWER);
  row("time at 95 s after the first desk", `${session.snapshot().budget.elapsedMs / 1000} s elapsed`);
  row("desks not called", session.snapshot().desks.filter((d) => d.decision === "not_called").map((d) => d.desk).join(", ") || "none");
  row("stopped by", session.snapshot().budget.stoppedBy || "none");
}
console.log(`\nBudget numbers in force: ${TURN_BUDGET.seconds} s, ${TURN_BUDGET.agentCalls} agent calls, ${TURN_BUDGET.deskCalls} desk calls (first plan ${TURN_BUDGET.firstPlanDeskCalls}, reserve ${TURN_BUDGET.reservedRecheckCalls}).`);
