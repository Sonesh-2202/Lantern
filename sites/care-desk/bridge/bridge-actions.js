// The reads this desk shares with other agent sites, through its action bridge. A hub's agent
// calls them from the hub's page; each runs here, in a hidden frame on this desk's origin.
// Public care reads are for any site, so the caller list is "*".
import { readDefinitions } from "../shared/care-actions.js";

/**
 * Register the shared reads.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  for (const definition of readDefinitions({ availability: "bridge", callerOrigins: ["*"] })) actions.register(definition);
}
