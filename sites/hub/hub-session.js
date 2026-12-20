// The one hub session on this page. The runtime's actions (site-actions.js) and the page
// both use it, so there is one vault and one consent gate.

/** The current session, from createSession in packages/core. */
let current = null;

/** Listener that renders the full local plan text (with local distances) directly in the page. */
let planListener = null;

/**
 * Set by the action wrapper while the runtime's own confirmation is what the visitor saw. The
 * core's export and check-in functions then need no second prompt.
 */
export const approvals = { runtime: false };

/**
 * @param {any} next
 */
export function setSession(next) {
  current = next;
}

/**
 * Register the page-only callback that receives rendered plan text (including local distances).
 * @param {((text: string, plan: any) => void) | null} listener
 */
export function setPlanListener(listener) {
  planListener = listener;
}

/**
 * Render the plan inside the page only; never return the text to the model.
 * @param {string} text
 * @param {any} plan
 */
export function notifyPlan(text, plan) {
  if (typeof planListener === "function") planListener(text, plan);
}

/**
 * @returns {any} the current session
 * @throws {Error} while the page is still starting
 */
export function session() {
  if (!current) throw new Error("The hub is not ready yet. Wait for the page to finish loading.");
  return current;
}
