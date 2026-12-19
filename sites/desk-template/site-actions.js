// The shelter desk's page actions. agent-manifest.json loads this module through
// "actions.module". Only the names in "actions.agentTools" become model tools, called
// website_<name>. The reads serve visitors on this page; hubs use bridge/bridge-actions.js.
import { readDefinitions, writeDefinitions } from "./shared/shelter-actions.js";

/**
 * Register the page's reads and its two DEMO writes.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  for (const definition of readDefinitions({ availability: "local-only", callerOrigins: [] })) actions.register(definition);
  for (const definition of writeDefinitions()) actions.register(definition);
}
