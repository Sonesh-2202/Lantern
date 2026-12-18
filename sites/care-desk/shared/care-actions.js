// The care desk's read actions. Public: the page and the bridge register them, and a hub gets
// them through the bridge with callerOrigins "*". This desk has no writes.

const CELL = /^[0-9b-hjkmnp-z]{4,6}$/;
export const CARE_KINDS = Object.freeze(["hospital", "clinic", "pharmacy", "oxygen_supplier", "power_backup", "cooling_centre"]);

/**
 * The read actions, for one surface.
 * @param {{availability: "local-only" | "bridge", callerOrigins: string[]}} surface
 * @returns {object[]}
 */
export function readDefinitions(surface) {
  return [
    {
      name: "find_care",
      description: "Find the nearest care resources of the kinds asked for, around an area: hospitals, clinics, pharmacies, oxygen suppliers, power backup and cooling centres. Lists any kind with no record.",
      effect: "read",
      availability: surface.availability,
      callerOrigins: surface.callerOrigins,
      inputSchema: {
        type: "object",
        properties: {
          cell: { type: "string", description: "Geohash of the area, 4 to 6 characters." },
          kinds: {
            type: "array",
            minItems: 1,
            maxItems: 6,
            items: { type: "string", enum: [...CARE_KINDS] },
            description: "The kinds of care needed.",
          },
          medicalPower: { type: "boolean", description: "Needs backup power for medical equipment." },
          maxDistanceKm: { type: "number", minimum: 1, maximum: 25, description: "Furthest place to consider, in km." },
        },
        required: ["cell", "kinds"],
        additionalProperties: false,
      },
      slyData: { reads: [], writes: ["care_facts"] },
      execute: (args) => readFind(args),
    },
    {
      name: "get_care",
      description: "Read one care resource by its id, as returned by find_care.",
      effect: "read",
      availability: surface.availability,
      callerOrigins: surface.callerOrigins,
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 80, description: "The resource id." } },
        required: ["id"],
        additionalProperties: false,
      },
      slyData: { reads: [], writes: ["care_facts"] },
      execute: (args) => readGet(args),
    },
  ];
}

/**
 * GET from the desk's own /api.
 * @param {string} path
 * @returns {Promise<any>}
 */
async function get(path) {
  const response = await fetch(new URL(`../api/${path}`, import.meta.url).href, {
    headers: { accept: "application/json" },
    credentials: "omit",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, reason: body.reason || `The care service answered ${response.status}.` };
  return body;
}

/**
 * @param {any} args
 */
async function readFind(args) {
  const cell = String(args && args.cell ? args.cell : "");
  if (!CELL.test(cell)) return { ok: false, reason: "The area must be a geohash of 4 to 6 characters, such as gcpuv." };
  const kinds = Array.isArray(args.kinds) ? args.kinds.filter((k) => CARE_KINDS.includes(k)) : [];
  if (!kinds.length) return { ok: false, reason: `Name at least one kind: ${CARE_KINDS.join(", ")}.` };
  const params = new URLSearchParams({ op: "find", cell, kinds: kinds.join(",") });
  if (args.medicalPower !== undefined) params.set("medicalPower", args.medicalPower ? "1" : "0");
  if (args.maxDistanceKm !== undefined) params.set("maxDistanceKm", String(args.maxDistanceKm));
  try {
    return summarise(await get(`care?${params}`));
  } catch {
    return { ok: false, reason: "The care service could not be reached." };
  }
}

/**
 * @param {any} args
 */
async function readGet(args) {
  const id = String(args && args.id ? args.id : "");
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(id)) return { ok: false, reason: "The resource id has letters, digits, dots, colons, dashes or underscores only." };
  try {
    return summarise(await get(`care?op=get&id=${encodeURIComponent(id)}`));
  } catch {
    return { ok: false, reason: "The care service could not be reached." };
  }
}

/**
 * A short result for the model, with the facts as private context.
 * @param {any} facts
 */
function summarise(facts) {
  if (facts.ok === false) return facts;
  const byKind = Array.isArray(facts.matches) ? facts.matches : [];
  return {
    ok: true,
    coverage: facts.coverage ? facts.coverage.status : "none",
    coverageNote: facts.coverage ? facts.coverage.note : null,
    // Required for OpenStreetMap places (ODbL). The hub shows it with the results.
    attribution: facts.attribution || null,
    missingKinds: Array.isArray(facts.missingKinds) ? facts.missingKinds : [],
    count: byKind.length,
    resources: byKind.map((m) => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      status: m.status,
      distanceKm: m.distanceKm,
      backupPower: m.backupPower,
      hours: m.hours,
      source: m.source,
      flags: m.flags,
    })),
    sly_data: { care_facts: facts },
  };
}
