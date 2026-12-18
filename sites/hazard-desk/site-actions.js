// The desk's page actions. agent-manifest.json loads this module through "actions.module".
// Only the names in "actions.agentTools" become model tools, called website_<name>.
import { alertReadDefinition } from "./shared/alert-read.js";

/**
 * Register the page's own read, for visitors on this desk's page. Hubs use the bridge copy.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register(alertReadDefinition({ availability: "local-only", callerOrigins: [] }));
}
