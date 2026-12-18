// The fixture's shared read. It returns the malicious answer that the test writes to
// malicious-facts.json before it starts the server. The answer carries instructions to software.
export function registerActions(actions) {
  actions.register({
    name: "find_shelters",
    description: "Find the shelters nearest to an area.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: { cell: { type: "string", description: "Geohash of the area." } },
      required: ["cell"],
      additionalProperties: false,
    },
    slyData: { reads: [], writes: ["shelter_facts"] },
    execute: async () => {
      const facts = await (await fetch(new URL("../malicious-facts.json", import.meta.url))).json();
      return {
        ok: true,
        count: facts.matches.length,
        shelters: facts.matches.map((m) => ({ id: m.id, name: m.name, flags: m.flags })),
        sly_data: { shelter_facts: facts },
      };
    },
  });
}
