// The actions this hub shares with other agent sites through its action bridge. None: the hub
// shares nothing, and its writes run only on its own page, after the visitor confirms.
/**
 * Register nothing for other sites.
 *
 * :param actions: The runtime registry facade (unused).
 */
export function registerActions(actions) {
  void actions;
}
