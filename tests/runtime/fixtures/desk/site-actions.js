// Test fixture: the desk's own page registers no actions. The shared read lives in
// bridge/bridge-actions.js, which the bridge loads for other sites.
/**
 * Register the page's actions with the runtime. None for this fixture.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  void actions;
}
