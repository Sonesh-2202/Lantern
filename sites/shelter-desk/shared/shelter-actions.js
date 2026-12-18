// The shelter desk's actions. Reads are public: the page and the bridge register them, and a
// hub gets them through the bridge with callerOrigins "*". The two writes are DEMO and
// irreversible: they run on this desk's own page only, after the visitor confirms. Writes are
// not shared over the bridge in this phase, so a hub can never make a hold or a report.

const CELL = /^[0-9b-hjkmnp-z]{4,6}$/;
export const REPORT_TYPES = Object.freeze(["shelter_full", "shelter_closed", "road_blocked", "flooding_seen", "power_out"]);

const FIND_SCHEMA = {
  type: "object",
  properties: {
    cell: { type: "string", description: "Geohash of the household's area, 4 to 6 characters." },
    partySize: { type: "integer", minimum: 1, maximum: 50, description: "How many people." },
    wheelchair: { type: "boolean", description: "Needs a wheelchair-accessible place." },
    stepFree: { type: "boolean", description: "Needs step-free access." },
    medicalPower: { type: "boolean", description: "Needs mains or generator power for medical equipment." },
    refrigeration: { type: "boolean", description: "Needs refrigeration for medicines." },
    pets: { type: "integer", minimum: 0, maximum: 50, description: "How many pets." },
    maxDistanceKm: { type: "number", minimum: 1, maximum: 25, description: "Furthest place to consider, in km." },
  },
  required: ["cell"],
  additionalProperties: false,
};

/**
 * The read actions, for one surface.
 * @param {{availability: "local-only" | "bridge", callerOrigins: string[]}} surface
 * @returns {object[]}
 */
export function readDefinitions(surface) {
  return [
    {
      name: "find_shelters",
      description: "Find the shelters nearest to an area, filtered by the needs given: party size, wheelchair or step-free access, medical power, refrigeration, pets. Unknown values are reported as unknown, never as yes or no.",
      effect: "read",
      availability: surface.availability,
      callerOrigins: surface.callerOrigins,
      inputSchema: FIND_SCHEMA,
      slyData: { reads: [], writes: ["shelter_facts"] },
      execute: (args) => readFind(args),
    },
    {
      name: "get_shelter",
      description: "Read one shelter by its id, as returned by find_shelters.",
      effect: "read",
      availability: surface.availability,
      callerOrigins: surface.callerOrigins,
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 80, description: "The shelter id." } },
        required: ["id"],
        additionalProperties: false,
      },
      slyData: { reads: [], writes: ["shelter_facts"] },
      execute: (args) => readGet(args),
    },
  ];
}

/**
 * The DEMO writes. Page only.
 * @returns {object[]}
 */
export function writeDefinitions() {
  return [
    {
      name: "request_shelter_hold",
      description: "DEMO: hold places at one open shelter for a household, for two hours. Nothing is reserved with the shelter. Asks the visitor to confirm first.",
      effect: "irreversible",
      availability: "local-only",
      callerOrigins: [],
      inputSchema: {
        type: "object",
        properties: {
          shelterId: { type: "string", maxLength: 80, description: "The id of a shelter from find_shelters." },
          partySize: { type: "integer", minimum: 1, maximum: 50, description: "How many places to hold." },
        },
        required: ["shelterId", "partySize"],
        additionalProperties: false,
      },
      slyData: { reads: [], writes: [] },
      execute: (args) => post({ op: "hold", ...args }),
    },
    {
      name: "report_field_update",
      description: "DEMO: record a ground report about one shelter, such as a full shelter or a blocked road nearby, so later searches show it. Report types only; no free text. Asks the visitor to confirm first.",
      effect: "irreversible",
      availability: "local-only",
      callerOrigins: [],
      inputSchema: {
        type: "object",
        properties: {
          shelterId: { type: "string", maxLength: 80, description: "The id of a shelter from find_shelters." },
          reportType: { type: "string", enum: [...REPORT_TYPES], description: "What was seen." },
        },
        required: ["shelterId", "reportType"],
        additionalProperties: false,
      },
      slyData: { reads: [], writes: [] },
      execute: (args) => post({ op: "report", ...args }),
    },
  ];
}

/**
 * Call the desk's feed with a GET and return its answer. The desk's origin serves /api.
 * @param {string} path
 * @returns {Promise<any>}
 */
async function get(path) {
  const response = await fetch(new URL(`../api/${path}`, import.meta.url).href, {
    headers: { accept: "application/json" },
    credentials: "omit",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, reason: body.reason || `The shelter service answered ${response.status}.` };
  return body;
}

/**
 * @param {object} body
 * @returns {Promise<any>}
 */
async function post(body) {
  const response = await fetch(new URL("../api/shelter-actions", import.meta.url).href, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    credentials: "omit",
    body: JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, reason: answer.reason || `The shelter service answered ${response.status}.` };
  return answer;
}

/**
 * @param {any} args
 */
async function readFind(args) {
  const cell = String(args && args.cell ? args.cell : "");
  if (!CELL.test(cell)) return { ok: false, reason: "The area must be a geohash of 4 to 6 characters, such as gcpuv." };
  const params = new URLSearchParams({ op: "find", cell });
  for (const [key, value] of Object.entries(args || {})) {
    if (key !== "cell" && value !== undefined && value !== null) params.set(key, String(value));
  }
  try {
    const facts = await get(`shelters?${params}`);
    if (facts.ok === false) return facts;
    return summarise(facts, "shelter_facts");
  } catch {
    return { ok: false, reason: "The shelter service could not be reached." };
  }
}

/**
 * @param {any} args
 */
async function readGet(args) {
  const id = String(args && args.id ? args.id : "");
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(id)) return { ok: false, reason: "The shelter id has letters, digits, dots, colons, dashes or underscores only." };
  try {
    const facts = await get(`shelters?op=get&id=${encodeURIComponent(id)}`);
    if (facts.ok === false) return facts;
    return summarise(facts, "shelter_facts");
  } catch {
    return { ok: false, reason: "The shelter service could not be reached." };
  }
}

/**
 * A short result for the model, with the facts as private context.
 * @param {any} facts
 * @param {string} key
 */
function summarise(facts, key) {
  const matches = Array.isArray(facts.matches) ? facts.matches : [];
  return {
    ok: true,
    coverage: facts.coverage ? facts.coverage.status : "none",
    coverageNote: facts.coverage ? facts.coverage.note : null,
    // Required for OpenStreetMap places (ODbL). The hub shows it with the results.
    attribution: facts.attribution || null,
    count: matches.length,
    shelters: matches.map((m) => ({
      id: m.id,
      name: m.name,
      status: m.status,
      availablePlaces: m.availablePlaces,
      distanceKm: m.distanceKm,
      source: m.source,
      flags: m.flags,
      unknowns: m.unknowns,
    })),
    sly_data: { [key]: facts },
  };
}
