// mode.js: the model mode the hub shows the visitor. One function, from the real state.
//
// The inputs are what the page can read: whether the visitor set their own AI key (BYOK), the demo
// proxy's state from GET /api/llm/status, whether the runtime's router is scripted (a mock or test
// router that returns canned replies), and the proxy's reason text. Nothing else sets the label.
// So a label never says a model answers when the router is scripted, or when no model is reached.
// No label contains the word "real".

/** The modes the label can show. */
export const DISPLAY_MODES = Object.freeze(["byok", "demo_proxy", "deterministic", "unavailable", "scripted"]);

/** Proxy states that mean the model could not be reached. "unreachable" is the page's own state. */
const PROXY_UNAVAILABLE = Object.freeze(["unavailable", "unreachable"]);

const RULES_ONLY = "Plans are built by rules, with no model call.";

/**
 * @typedef {object} ModeInput
 * @property {boolean} [hasKey]        The visitor has set their own key (BYOK).
 * @property {string | null} [proxyState]  The demo proxy's state, or null when not read.
 * @property {string | null} [proxyReason] The proxy's plain reason text, shown after the label.
 * @property {boolean} [scripted]      The runtime's router is a scripted or mock router.
 *
 * @typedef {object} ModeLabel
 * @property {"byok" | "demo_proxy" | "deterministic" | "unavailable" | "scripted"} mode
 * @property {boolean} real  True only when a model that is not scripted answers (BYOK, demo proxy).
 * @property {string} label  The text the page shows.
 */

/**
 * The mode to show. A scripted router wins over everything: its replies are canned, so no label
 * may suggest a model answered. Then the visitor's own key. Then the demo proxy, when it is live.
 * A proxy that could not be reached is "unavailable". Any other state runs the rules.
 * @param {ModeInput} [input]
 * @returns {ModeLabel}
 */
export function describeMode(input = {}) {
  const proxy = typeof input.proxyState === "string" ? input.proxyState : null;
  const reason = typeof input.proxyReason === "string" && input.proxyReason.trim() ? ` ${input.proxyReason.trim()}` : "";
  if (input.scripted === true) {
    return { mode: "scripted", real: false, label: "Scripted test router: replies are canned, not from a model." };
  }
  if (input.hasKey === true) {
    return { mode: "byok", real: true, label: "Your own AI key: model replies come from the provider you set up." };
  }
  if (proxy === "live") {
    return { mode: "demo_proxy", real: true, label: "Demo model on: Otari, through the Lantern proxy." };
  }
  if (proxy !== null && PROXY_UNAVAILABLE.includes(proxy)) {
    return { mode: "unavailable", real: false, label: `The demo model is not reachable right now. ${RULES_ONLY}${reason}` };
  }
  return { mode: "deterministic", real: false, label: `${RULES_ONLY}${reason}` };
}
