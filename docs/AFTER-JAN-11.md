# After 11 January 2027

The feature freeze is in force (see `docs/DECISIONS.md`). Until the freeze is lifted, only bug
fixes and the planned phases (hub, proxy, template, sensor, hardening) are built. A new idea goes
here instead of into the code.

## Needs native-speaker review

Every non-English value in these four files is safety text. Each one needs native-speaker review, and none has had it yet. Do not show it to a household before that review.

| File | Language | Keys |
|---|---|---|
| `packages/core/src/strings/de.js` | German | 168 |
| `packages/core/src/strings/es.js` | Spanish | 168 |
| `packages/core/src/strings/ta.js` | Tamil | 168 |
| `packages/core/src/strings/hi.js` | Hindi | 168 |

Review in this order, because these carry the safety meaning:

1. The warnings (`warn.*`), the emergency call line (`step.callEmergency`), and the instruction
   wording (`step.follow*`).
2. The go-bag items (`bag.*`) and the travel estimate wording (`travel.*`, `assume.*`).
3. The plan title, section titles, and the confidence wording.
4. The printable pack (`pack.*`), which carries the "may be out of date" notice.

The unsafe-phrase list in `packages/core/src/verify.js` also needs review in each language.
Reviewers may add phrases, but the tests check that every language has its own entries.

## Known limits, for later

- Desk-written flags and unknowns (`shelters.js`, `care.js`, for example "far on foot" and
  "power for medical devices") stay in English inside non-English plans. The desk writes them.
  The fix is to send them as keys, as the route module already does.
- The authority's own alert wording (headline, instruction, event) stays in the language the
  authority wrote it. That is correct for a verbatim warning, but the label around it is translated.
- Check-in messages (`dispatch.js`) and change prompts (`watch.js`) are English. They are not
  plan text, so they were left out of the translation.
- The sensor desk is not built. A flood triage defers its sensor call to make room for the first
  plan's three desk calls (see `docs/ARCHITECTURE.md`, section 3). Any sensor reading is missing
  from the first plan.
- The DRILL banner on the desk page (`?drill=1` in the browser) is not built. The desk API and
  the bridge read do serve drill data. The hub's drill flow is built in `sites/hub/site.js`.
- The printable page has minimal styling only. The front-end phase restyles it.
- The poster is English only. Its sample desk URL is `https://riverside-desk.example.org` (`sites/desk-template/config/orgs.json`) until real desks are deployed.
- Only a fixed set of phrases is blocked by `verify.js`. It is a safety net, not a classifier.

## Parked ideas

- A sensor desk for river gauges.
- Emergency types beyond the current list, for example a cyclone type of its own (drill
  cyclones use `storm` today).
- More languages (for example French or Brazilian Portuguese), each with its own review.
- More drill scenarios (earthquake, heatwave).
- A poster in each plan language.
- Check-in and change-prompt text in the five plan languages.
- A second inference provider. Dropped at the Phase 4 gate (see `docs/DECISIONS.md`); failover stays
  inside Otari.
- Two-agent HOCON network layout (`SPEC-06`): Stage 1 `check_site` accepts 1 agent; strict spec §6
  asks for a second internal agent. Deferred during feature freeze.
- P2/P3 items logged during the 2026-12-20 verification pass (`docs/VERIFY-FINDINGS.md`):
  - `validateRegions` bbox bounds and IANA `timeZone` validation (`QUAL-13`).
  - `toIso` strict calendar validation and future-date freshness wording (`QUAL-15`, `QUAL-16`).
  - `geohashEncode`/`bboxContains`/`overpassQuery` `NaN` guards and missing Overpass `id` guard (`QUAL-17`).
  - Printable pack timezone/DST offset display (`QUAL-18`).
  - Parallelizing `hazard-desk/api/alerts.js` feed reads and caching JSON/XML config reads (`QUAL-20`, `QUAL-26`).
  - `sanitize.js` non-English injection patterns & `verify.js` field-scoped number binding (`SEC-13` partial, `SAFE-26`).
  - `tools/check-secrets.mjs` quoted env-var / URL credential / JWT patterns & placeholder narrowing (`SEC-19`).
  - `posters.mjs` `deskUrl` credential/https check & CSP meta tag (`SEC-20` poster side).
  - Unifying `shelter-desk` and `desk-template` shared API/store code and removing unused helpers (`QUAL-27`).
  - Browser-visible DOM error tests for invalid network / composition cycle / over-budget (`SPEC-12`).
  - Aligning desk manifest `base_url` / `byok_router` / `model_name` hints (`SPEC-08`).
  - Updating stale Phase 4/5 wording in `packages/core/src/hub.js:45` and `docs/ARCHITECTURE.md` (`DRIFT-13`).
  - Keeping English `DRILL` prefix inside translated `drill.banner` and `pack.drill` (`DRIFT-10` / `SAFE-23`).
  - Coarsening 0.1 km local distances in `compose_plan.text` (`templateText(plan)`) before returning to the LLM (`SEC-06` residual).
  - Making `chrome_leak_test.mjs` test A2 widened-sentence gate refusal directly, case-insensitive canary scan, and `scripted` mode flag (`TEST-16`..`TEST-18`).
  - Decoding QR SVG output directly in `posters.test.mjs` (`TEST-23`) and adding assertions to `scenario_counts.mjs` (`TEST-20`).
