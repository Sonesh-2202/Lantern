// The care desk's page actions. agent-manifest.json loads this module through "actions.module".
// Only the names in "actions.agentTools" become model tools, called website_<name>.
import { readDefinitions } from "./shared/care-actions.js";

/**
 * Register the page's reads.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  for (const definition of readDefinitions({ availability: "local-only", callerOrigins: [] })) actions.register(definition);
}
