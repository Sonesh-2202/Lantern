// The mode label: one function reads the real state, and the label never says a model answers when
// the router is scripted, or claims "real" for anything else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describeMode, DISPLAY_MODES } from "../src/index.js";

/** Every proxy state the page can hold, plus the unknown and not-yet-read cases. */
const PROXY_STATES = [null, "live", "disabled", "expired", "budget_refused", "unavailable", "unreachable", "something_new"];
/** Reasons as llm.js and the page write them. None may carry the word "real". */
const PROXY_REASONS = [null, "The demo model is answering.", "The demo model is switched off by its operator.", "The demo model is not reachable right now."];

test("mode: the label is derived from the state, in this order: scripted, own key, demo proxy, unavailable, rules", () => {
  assert.deepEqual([...DISPLAY_MODES], ["byok", "demo_proxy", "deterministic", "unavailable", "scripted"]);
  assert.equal(describeMode({ hasKey: true, proxyState: "live", scripted: true }).mode, "scripted", "a scripted router wins over everything");
  assert.equal(describeMode({ hasKey: true, proxyState: "live" }).mode, "byok", "the visitor's own key wins over the demo proxy");
  assert.equal(describeMode({ proxyState: "live" }).mode, "demo_proxy");
  assert.equal(describeMode({ proxyState: "unavailable" }).mode, "unavailable");
  assert.equal(describeMode({ proxyState: "unreachable" }).mode, "unavailable", "the page's own 'could not read the status' state");
  assert.equal(describeMode({ proxyState: "disabled" }).mode, "deterministic");
  assert.equal(describeMode({ proxyState: "expired" }).mode, "deterministic");
  assert.equal(describeMode({ proxyState: "budget_refused" }).mode, "deterministic");
  assert.equal(describeMode({}).mode, "deterministic", "nothing read, nothing claimed");
  assert.equal(describeMode({ proxyState: "something_new" }).mode, "deterministic", "an unknown state is never treated as live");
});

test("mode: a scripted router is never labelled real, whatever else is true", () => {
  for (const hasKey of [false, true]) for (const proxyState of PROXY_STATES) for (const proxyReason of PROXY_REASONS) {
    const shown = describeMode({ hasKey, proxyState, proxyReason, scripted: true });
    assert.equal(shown.mode, "scripted", JSON.stringify({ hasKey, proxyState }));
    assert.equal(shown.real, false);
    assert.doesNotMatch(shown.label, /\breal\b/i);
  }
});

test("mode: no label in any combination of inputs says 'real', and only BYOK and a live demo proxy count as real", () => {
  for (const scripted of [false, true]) for (const hasKey of [false, true]) for (const proxyState of PROXY_STATES) for (const proxyReason of PROXY_REASONS) {
    const shown = describeMode({ hasKey, proxyState, proxyReason, scripted });
    assert.doesNotMatch(shown.label, /\breal\b/i, JSON.stringify({ scripted, hasKey, proxyState }));
    const expectReal = !scripted && (hasKey || proxyState === "live");
    assert.equal(shown.real, expectReal, JSON.stringify({ scripted, hasKey, proxyState }));
    assert.ok(DISPLAY_MODES.includes(shown.mode));
  }
});

test("mode: the rules-only labels say no model is called, and carry the proxy's plain reason", () => {
  const off = describeMode({ proxyState: "budget_refused", proxyReason: "The demo model has no budget left for now." });
  assert.equal(off.mode, "deterministic");
  assert.match(off.label, /Plans are built by rules, with no model call\./);
  assert.match(off.label, /no budget left/);
  const down = describeMode({ proxyState: "unreachable", proxyReason: "The demo model's status could not be read." });
  assert.equal(down.mode, "unavailable");
  assert.match(down.label, /not reachable right now/);
  assert.match(down.label, /no model call/);
});

test("mode: the hub's page and its runtime wiring never use 'real LLM' or 'real model' wording", () => {
  for (const file of ["site.js", "hub-card.js", "site-actions.js", "index.html"]) {
    const text = readFileSync(new URL(`../../../sites/hub/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, /real (LLM|model)/i, `${file} says real`);
  }
});
