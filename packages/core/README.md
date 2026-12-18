# @lantern/core

Pure, deterministic domain logic for Lantern. Plain ES modules with JSDoc types, checked
by `tsc --checkJs`. No dependencies and no I/O: the same files run in browsers, Node and
Vercel Functions. Callers inject the clock (`now`) and do all fetching.

| Module | What it does |
|---|---|
| `household.js` | Vault profile schema and validation. Functional flags only; medical-sounding keys are refused. `functionalSummary` has no names, contacts or location. |
| `disclosure.js` | `planDisclosure(household, intent, destination, {grants})`: the policy table, field precision and the exact outgoing sentence. The model can pick a capability, never a field. |
| `consent.js` | The gate the hub installs as `engine.onConsent`: exact-match only, single use, never `"always"`, receipts for every decision. |
| `receipts.js` | Consent receipts with content-hash ids; export and tamper-evident import. |
| `xml.js` | Small strict XML reader (no DOCTYPE, bounded size and depth). |
| `cap.js` | CAP 1.1/1.2 XML and api.weather.gov GeoJSON into one alert shape; RSS, Atom and SACHET HTML indexes. |
| `hazard.js` | Active windows, point-in-area matching (never "outside" on incomplete geometry), WMO register parsing and verification, flood outlook (labelled model estimate), nearby quakes. |
| `regions.js` | Global-first source routing from `config/regions.json`. |
| `demo.js` | A `DEMO DATA` alert for any location (CAP status Exercise, hidden unless demo mode). |
| `shelters.js`, `care.js` | Records, validation, matching with freshness penalties and plain explanations. |
| `osm.js` | Overpass query and unverified OSM fallback records. |
| `route.js` | Time-to-leave with bands, assumptions and explicit unknowns. |
| `classify.js` | All-hazards triage; model proposals can raise urgency, never lower it. |
| `facts.js` | Wire format of `hazard_facts`, `shelter_facts`, `care_facts`; hub-side readers treat them as untrusted. |
| `plan.js` | Structured Plan JSON from facts, and its deterministic English text. |
| `verify.js` | Checks model wording against the plan; falls back to the template. |
| `watch.js` | Diffs refreshed facts and sensor readings into escalation prompts. |
| `dispatch.js` | Check-in message and `sms:` / `mailto:` / Web Share payloads. |
| `sanitize.js` | Untrusted text cleaning, injection flags, quoting, deep sanitising. |

Run from the repo root: `npm test` and `npm run typecheck`.
