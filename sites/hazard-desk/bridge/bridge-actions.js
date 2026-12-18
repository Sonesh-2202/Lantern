// The actions this desk shares with other agent sites, through its action bridge. A hub's
// agent calls them from the hub's page. The read runs here, in a hidden frame on this
// desk's origin, so it only fetches the desk's own public feed.
import { alertReadDefinition } from "../shared/alert-read.js";

/**
 * Register the shared read. Public alerts are for any site, so the caller list is "*".
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register(alertReadDefinition({ availability: "bridge", callerOrigins: ["*"] }));
}
