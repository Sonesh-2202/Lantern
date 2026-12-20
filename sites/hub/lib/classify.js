// classify.js: all-hazards triage. Maps a situation to emergency types, urgency, the
// capabilities to use, which desks to call, and constraint changes ("road is blocked",
// "power just died", "we can't walk far").
//
// The model may propose a triage. normaliseTriage keeps only known values, and the
// deterministic floor from classifySituation can be raised by the model but never
// lowered: if the text says someone is trapped, urgency stays "immediate".

export const EMERGENCY_TYPES = Object.freeze([
  "flood", "storm", "wildfire", "earthquake", "tsunami", "landslide", "heatwave", "cold",
  "power_outage", "medical", "chemical", "structural", "air_quality", "missing_person", "other",
]);
export const URGENCY_LEVELS = Object.freeze(["routine", "soon", "urgent", "immediate"]);
export const TRIAGE_CAPABILITIES = Object.freeze([
  "hazard_check", "shelter_match", "shelter_hold", "field_report", "care_find", "sensor_read", "route_estimate", "family_checkin",
]);

/** Keyword rules. English plus a few German, Spanish, Tamil and Hindi words for the showcase regions. */
const TYPE_RULES = [
  ["flood", /\b(flood\w*|water (is )?(rising|coming in|entering|getting in)|inundat\w*|overflow\w*|storm surge|hochwasser|inundaci\w*)\b|überschwemm|வெள்ளம்|வெள்ளப்பெருக்கு|बाढ़/i],
  ["storm", /\b(cyclone|hurricane|typhoon|tornado|storm|gale|high winds?|sturm|orkan|hurac[aá]n|tormenta)\b|புயல்|चक्रवात|तूफान/i],
  ["wildfire", /\b(wild ?fire|bush ?fire|forest fire|smoke|flames?|fire|burning|waldbrand|feuer|incendio)\b|காட்டுத்தீ|தீ விபத்து|आग/i],
  ["earthquake", /\b(earthquake|quake|tremor|aftershock|erdbeben|sismo|terremoto)\b|நிலநடுக்க|भूकंप/i],
  ["tsunami", /\b(tsunami)\b|சுனாமி|सुनामी/i],
  ["landslide", /\b(landslide|mudslide|rockfall|erdrutsch|deslizamiento)\b|நிலச்சரிவு|भूस्खलन/i],
  ["heatwave", /\b(heat ?wave|heatstroke|heat stroke|extreme heat|too hot|hitzewelle|ola de calor)\b|வெப்ப அலை|लू/i],
  ["cold", /\b(cold wave|freezing|blizzard|snow ?storm|hypothermia|frost|kältewelle)\b|शीत लहर/i],
  ["power_outage", /\b(power (cut|outage|failure|is out|went out|died|is off|off)|blackout|no (power|electricity)|electricity (is )?(out|gone|off)|stromausfall|apag[oó]n)\b|மின்வெட்டு|बिजली (गुल|नहीं)/i],
  ["medical", /\b(medical|medicine|oxygen|ventilator|dialysis|insulin|injur\w*|bleeding|unconscious|not breathing|can'?t breathe|cannot breathe|heart attack|stroke)\b|nicht atmen|no puedo respirar|மூச்சு விட முடியவில்லை|सांस नहीं ले/i],
  ["chemical", /\b(chemical|gas leak|toxic|fumes|spill|hazmat|ammonia|chlorine|gasleck)\b/i],
  ["structural", /\b(collaps\w*|crack(ed|s)? in (the )?(wall|building)|building (is )?unsafe|roof (fell|caved)|einsturz)\b/i],
  ["air_quality", /\b(air quality|smog|haze|aqi|pollution)\b/i],
  ["missing_person", /\b(missing|can'?t (find|reach|contact)|lost contact|stranded|separated from|haven'?t heard)\b/i],
];

const IMMEDIATE = /\b(trapped|right now|immediately|rising fast|coming in|inside the house|on fire|can'?t breathe|cannot breathe|not breathing|unconscious|bleeding|collaps\w*|help me|sos|eingeschlossen|sofort|nicht atmen|bewusstlos|atrapad[oa]|de inmediato|no puedo respirar|inconsciente)\b|சிக்கிக்கொண்ட|மூச்சு விட முடியவில்லை|உடனடியாக|फंस गया|फंसी हुई|सांस नहीं ले|तुरंत|बेहोश/i;
const URGENT = /\b(soon|tonight|within (an|the next|\d+) hours?|evacuat\w*|warning|order|getting worse|worsening|approaching|evakuier\w*|warnung|evacuar|alerta|empeora)\b|வெளியேற|எச்சரிக்கை|खाली करें|चेतावनी/i;
const LIFE_THREAT = /\b(trapped|can'?t breathe|cannot breathe|not breathing|unconscious|severe bleeding|bleeding heavily|heart attack|stroke|on fire|drowning|chest pain|eingeschlossen|kann nicht atmen|atme[tn]? nicht|bewusstlos|herzinfarkt|schlaganfall|atrapad[oa]|no puedo respirar|no respira|inconsciente|infarto|derrame)\b|சிக்கிக்கொண்ட|மூச்சு விட முடியவில்லை|மயக்கம்|நெஞ்சுவலி|फंस गया|फंसी हुई|सांस नहीं ले|बेहोश|दिल का दौरा/i;

const CONSTRAINT_RULES = [
  ["roadBlocked", /\b(road|street|bridge|route|way) (is |was )?(blocked|closed|flooded|washed out|impassable)|blocked road|straße (ist )?(gesperrt|überflutet)|calle (está )?(inundada|cortada|bloqueada)\b|சாலை (மூட|வெள்ளம்)|सड़क (बंद|डूब)/i, true],
  ["powerOut", /\b(power|electricity) (just )?(died|went out|is out|is off|cut)|blackout|no (power|electricity)|stromausfall|kein strom|apag[oó]n|sin luz\b|மின்வெட்டு|बिजली (गुल|नहीं|बंद)/i, true],
  ["limitedMobility", /\b(can'?t walk (far|much|long)|cannot walk (far|much)|difficulty walking|walk slowly|on crutches|nicht weit laufen|no puedo caminar lejos)\b|நடக்க முடியவில்லை|चल नहीं सक/i, true],
  ["noVehicle", /\b(no car|don'?t have a car|without a car|no vehicle|car (is )?(broken|flooded|won'?t start)|kein auto|sin coche|sin carro)\b|வாகனம் இல்லை|गाड़ी नहीं/i, true],
  ["shelterFull", /\b(shelter (is )?full|no space at the shelter|turned away|notaufnahme voll|unterkunft voll|refugio lleno)\b|முகாம் நிரம்பி|आश्रय भरा/i, true],
  ["phoneBatteryLow", /\b(battery (is )?(low|dying)|phone (is )?dying|akku leer|batería baja)\b|பேட்டரி குறை|बैटरी कम/i, true],
];

/**
 * @typedef {object} Triage
 * @property {string[]} types
 * @property {"routine" | "soon" | "urgent" | "immediate"} urgency
 * @property {boolean} lifeThreat  Call the emergency number first.
 * @property {string[]} capabilities
 * @property {Record<string, boolean>} constraints
 * @property {string[]} reasons
 */

/**
 * Deterministic triage of a situation description. Works with no model.
 * @param {unknown} text
 * @param {{powerDependent?: number, worstMobility?: string} | null} [summary]  Functional summary, for needs the text does not mention.
 * @returns {Triage}
 */
export function classifySituation(text, summary = null) {
  const s = typeof text === "string" ? text.slice(0, 4000) : "";
  const types = [];
  const reasons = [];
  for (const [type, re] of TYPE_RULES) if (/** @type {RegExp} */ (re).test(s)) { types.push(/** @type {string} */ (type)); reasons.push(`mentions ${type}`); }
  /** @type {Record<string, boolean>} */
  const constraints = {};
  for (const [name, re] of CONSTRAINT_RULES) if (/** @type {RegExp} */ (re).test(s)) constraints[/** @type {string} */ (name)] = true;
  if (constraints.powerOut && !types.includes("power_outage")) types.push("power_outage");
  if (!types.length) types.push("other");

  const lifeThreat = LIFE_THREAT.test(s);
  /** @type {Triage["urgency"]} */
  let urgency = lifeThreat || IMMEDIATE.test(s) ? "immediate" : URGENT.test(s) ? "urgent" : types.includes("other") ? "routine" : "soon";
  if (lifeThreat) reasons.push("describes a threat to life");
  if (summary && summary.powerDependent && types.includes("power_outage") && urgency !== "immediate") {
    urgency = "urgent";
    reasons.push("power outage with a power-dependent medical device in the household");
  }
  /** @type {Triage} */
  const triage = { types: sortTypes(types), urgency, lifeThreat, capabilities: [], constraints, reasons };
  triage.capabilities = capabilitiesFor(triage, summary);
  return triage;
}

/** @param {string[]} types */
function sortTypes(types) {
  return EMERGENCY_TYPES.filter((t) => types.includes(t));
}

/**
 * Which capabilities a triage needs. Hazard checks always come first, because official
 * alerts are the source of truth.
 * @param {{types: string[], urgency: string, constraints: Record<string, boolean>}} t
 * @param {{powerDependent?: number} | null} summary
 * @returns {string[]}
 */
export function capabilitiesFor(t, summary) {
  const caps = new Set(["hazard_check"]);
  const evac = ["flood", "storm", "wildfire", "tsunami", "landslide", "chemical", "structural", "earthquake", "heatwave", "cold"];
  if (t.types.some((x) => evac.includes(x)) || t.constraints.shelterFull) { caps.add("shelter_match"); caps.add("route_estimate"); }
  if (t.types.includes("flood")) caps.add("sensor_read");
  if (t.types.some((x) => ["medical", "power_outage", "heatwave", "cold", "air_quality"].includes(x)) || (summary?.powerDependent && t.types.includes("power_outage"))) caps.add("care_find");
  if (t.constraints.roadBlocked || t.constraints.shelterFull) caps.add("field_report");
  if (t.types.includes("missing_person") || t.urgency === "immediate" || t.urgency === "urgent") caps.add("family_checkin");
  return TRIAGE_CAPABILITIES.filter((c) => caps.has(c));
}

/**
 * Validate a model-proposed triage against the deterministic floor. Unknown values are
 * dropped. Types and capabilities are unioned with the floor's; urgency is the higher of
 * the two; lifeThreat stays true if either says so.
 * @param {unknown} proposal
 * @param {Triage} floor  classifySituation of the same text.
 * @returns {Triage & {dropped: string[]}}
 */
export function normaliseTriage(proposal, floor) {
  const p = /** @type {any} */ (proposal) || {};
  const dropped = [];
  const types = new Set(floor.types.filter((x) => x !== "other"));
  for (const t of Array.isArray(p.types) ? p.types : []) EMERGENCY_TYPES.includes(t) ? types.add(t) : dropped.push(`type ${String(t).slice(0, 40)}`);
  if (!types.size) types.add("other");
  const caps = new Set(floor.capabilities);
  for (const c of Array.isArray(p.capabilities) ? p.capabilities : []) TRIAGE_CAPABILITIES.includes(c) ? caps.add(c) : dropped.push(`capability ${String(c).slice(0, 40)}`);
  const proposed = URGENCY_LEVELS.indexOf(p.urgency);
  if (p.urgency !== undefined && proposed < 0) dropped.push(`urgency ${String(p.urgency).slice(0, 40)}`);
  const urgency = URGENCY_LEVELS[Math.max(URGENCY_LEVELS.indexOf(floor.urgency), proposed)];
  if (proposed >= 0 && proposed < URGENCY_LEVELS.indexOf(floor.urgency)) dropped.push(`lower urgency ${p.urgency} (kept ${floor.urgency})`);
  return {
    types: sortTypes([...types]),
    urgency: /** @type {Triage["urgency"]} */ (urgency),
    lifeThreat: floor.lifeThreat || p.lifeThreat === true,
    capabilities: TRIAGE_CAPABILITIES.filter((c) => caps.has(c)),
    constraints: { ...floor.constraints },
    reasons: floor.reasons.slice(),
    dropped,
  };
}

/**
 * Map triage capabilities to disclosure calls in order: which desk type, and which
 * disclosure capability. Local capabilities (route, check-in) are not desk calls.
 * @param {Triage} t
 * @returns {{destinationType: string, capability: string}[]}
 */
export function deskCalls(t) {
  /** @type {Record<string, string>} */
  const desk = { hazard_check: "hazard", sensor_read: "sensor", shelter_match: "shelter", care_find: "care" };
  return t.capabilities.filter((c) => desk[c]).map((c) => ({ destinationType: desk[c], capability: c }));
}
