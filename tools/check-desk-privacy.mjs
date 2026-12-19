#!/usr/bin/env node
// Zero inbound sly_data for the desks. Exits 1 on any problem.
//
//   node tools/check-desk-privacy.mjs
//
// For every desk in config/registry.json, the built network must:
//   - have no allow.from_downstream and no allow.to_downstream on any agent. A desk accepts no
//     private context from a caller: the request text, which is the approved disclosure
//     sentence, is its only input;
//   - have a front agent whose only tool parameter is "request";
//   - send upstream only the keys its role owns (hazard_facts, shelter_facts or care_facts).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const registry = JSON.parse(readFileSync(path.join(ROOT, "config", "registry.json"), "utf8"));
const OWNED = { hazard: "hazard_facts", shelter: "shelter_facts", care: "care_facts" };
// The desk template is a copy of the shelter desk for community use. It is not a live desk, so it is
// not in the registry (its origin is set by its own deploy), but its network is checked the same way.
const TEMPLATE_DESKS = [{ id: "desk-template", role: "shelter", folder: "sites/desk-template", network: "desk_template" }];
const problems = [];
const desks = [...registry.desks, ...TEMPLATE_DESKS];

for (const desk of desks) {
  const file = path.join(ROOT, desk.folder, `${desk.network}.network.json`);
  if (!existsSync(file)) {
    problems.push(`${desk.id}: ${path.relative(ROOT, file)} is not built`);
    continue;
  }
  const network = JSON.parse(readFileSync(file, "utf8"));
  for (const agent of network.tools || []) {
    const allow = agent.allow || {};
    if (allow.from_downstream !== undefined) problems.push(`${desk.id}: agent ${agent.name} accepts sly_data from callers (allow.from_downstream)`);
    if (allow.to_downstream !== undefined) problems.push(`${desk.id}: agent ${agent.name} sends sly_data to partners (allow.to_downstream)`);
  }
  const front = (network.tools || []).find((a) => a.name === network.front_agent || a.name === (network.front_man || desk.network));
  const frontAgent = (network.tools || []).find((a) => a.allow && a.allow.to_upstream) || front;
  if (!frontAgent) {
    problems.push(`${desk.id}: no front agent found`);
    continue;
  }
  const params = frontAgent.function && frontAgent.function.parameters && frontAgent.function.parameters.properties;
  if (!params || Object.keys(params).join(",") !== "request") {
    problems.push(`${desk.id}: the front agent must take only "request" (the disclosure sentence), not ${Object.keys(params || {}).join(", ") || "nothing"}`);
  }
  const upstream = frontAgent.allow && frontAgent.allow.to_upstream && frontAgent.allow.to_upstream.sly_data;
  const keys = Array.isArray(upstream) ? upstream : [];
  for (const key of keys) {
    if (key !== OWNED[desk.role]) problems.push(`${desk.id}: sends ${key} upstream; a ${desk.role} desk sends only ${OWNED[desk.role]}`);
  }
}

if (problems.length) {
  console.error(`FAILED: ${problems.length} privacy problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OK: ${desks.length} desks accept no inbound sly_data (${registry.desks.length} registered, ${TEMPLATE_DESKS.length} template)`);
