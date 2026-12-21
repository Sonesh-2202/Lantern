# Architecture

Lantern is a household crisis guide built from independent agent desks and one hub, all in
the visitor's browser. Official alerts are the source of truth. This page records the design
rules that the code enforces, and where each one is enforced. `docs/DECISIONS.md` records
when and why each rule was chosen.

## 1. Parts

- `packages/core/`: pure domain logic (facts, triage, plan, pack, translation). No I/O and no
  randomness. Runs unchanged in browsers and in Node. Each desk vendors a copy into `lib/`.
- `packages/server-kit/`: shared serverless helpers (`env.js`, `http.js`, `overpass.js`, `store.js`)
  for Upstash/KV credentials, streaming response caps, same-origin checks, and Overpass mirror fallback.
  Vendored into each site's `server-kit/` by `tools/vendor.mjs`.
- `frontend/`: React 19 + Vite 6 hub UI (`hooks/`, `services/`, `components/`, `i18n/`, `styles/`),
  compiled into `sites/hub/app/{hub.js,hub.css}`. Freshness is enforced by `tools/gate.mjs`.
- `sites/hazard-desk`, `sites/shelter-desk`, `sites/care-desk`: static agent sites, each with
  one small serverless API. A desk reads public data and returns `*_facts` as private context.
- The hub (Phase 4): one agent site that calls the desks directly, checks their facts, asks
  the visitor before any partner call, and builds the plan with `core`.
- `config/registry.json`: which desks exist and where they cover. `config/regions.json`: the
  global sources and the official alert feeds by bounding box.

## 2. Operating modes (the hub, Phase 4)

The hub runs in exactly one of three modes. The active mode is written into the hub's state
and shown to the visitor, so a demo never looks like a live model run when it is not.

| Mode | Model | What it is for |
|---|---|---|
| `byok` | The visitor's own key, sent to the router the visitor chose | Real use with the visitor's account |
| `demo_proxy` | Our proxy (`sites/hub/api/llm.js`), Otari only. Runs only while the proxy state is `live` | Judging and demos, on our account |
| `deterministic` | None. The hub renders the plan with `core` (`templateText`) | Works with no model and no key |

A `deterministic` plan is always complete. Model wording is used only when `verify.js` accepts
it, and the deterministic text is the fallback.

## 3. Turn budget (per visitor message)

Limits from the runtime plus the hub's own targets:

- 90 s of model time per visitor message.
- 24 agent calls per message.
- 4 desk calls per message: at most 3 desk calls for the first plan, and keep 1 in reserve for
  one mid-crisis re-check of the hazard desk.
- The runtime also allows one call per partner per message, and nests at most 5 deep.

Each new visitor message starts a new budget, as the runtime does for its own limits. The hub calls
`beginTurn()` for each message: the runtime's message run in `sites/hub/site.js`, and each press of
"Make the plan". Desk calls, agent calls and the 90 s clock start again at zero. Facts and the plan
from earlier messages stay, so a re-check in a later message adds to them. A page reload or a new
household starts a new session with a fresh budget too.

`packages/core/src/budget.js` holds these numbers (`TURN_BUDGET`). `chooseFirstPlanDesks` picks
the first plan's desk calls in this order: hazard, shelter, care, sensor. The sensor reading is
not part of the first plan at all: the hub fetches it on the reserved call of the mid-crisis
re-check and in watch refreshes (owner's decision). `packages/core/test/governance.test.mjs` pins these numbers
against this page.

## 4. Action effects and the irreversible rule

The runtime asks the visitor before an `irreversible` action and runs `read` and `write`
actions without a dialog. So every action that sends data out of the device or contacts a
person is `irreversible`. The table is in `packages/core/src/effects.js` (`ACTION_EFFECTS`),
and a test checks that each desk registers exactly these effects.

| Action | Where | Effect | Why |
|---|---|---|---|
| `get_active_alerts` | hazard desk | read | Public alerts, shared through the bridge |
| `find_shelters`, `get_shelter` | shelter desk | read | Public places |
| `find_care`, `get_care` | care desk | read | Public places |
| `request_shelter_hold` | shelter desk, own page | irreversible | Contacts a shelter (DEMO: records a hold) |
| `report_field_update` | shelter desk, own page | irreversible | Sends a ground report to the desk |
| `get_disclosure_view` | hub | read | Shows what would leave the device |
| `compose_plan`, `save_plan`, `record_consent_receipt` | hub | write | Stays in this browser |
| `export_plan_pack` | hub | irreversible | Household details leave the vault as a file |
| `prepare_checkin_dispatch` | hub | irreversible | Sends a message to a family member |

Writes are never shared through the bridge. A hub cannot make a hold or a report.

## 5. Drill mode

A drill is practice data for rehearsing the flow with no live alert.

- Two scenarios, `cyclone` and `flood` (`packages/core/src/drill.js`). Fixtures only: a drill
  answer never reads a feed.
- Desk: `GET /api/alerts?cell=<cell>&drill=1&scenario=<cyclone|flood>`. Without `drill=1` the
  `scenario` parameter does nothing. The bridge read `get_active_alerts` takes the same
  `scenario` argument and returns the same drill answer.
- Every drill output carries the marker `"label": "DRILL"` on its facts and on each alert.
  Each alert's wording starts with `DRILL:`, and the plan text says `DRILL DATA`.
- `readHazardFacts` refuses drill facts unless `allowDrill` is set. A drill alert without the
  facts-level marker is refused outright, so drill data cannot hide in live data.
- `buildPlan` throws on drill facts unless `drillMode` is set.
- The hub's own drill flow (`runDrill`, `#run-drill`, and `?drill=<scenario>&start=1`) runs in
  `sites/hub/site.js` and is verified in Chrome by `tests/hub/drill_start_check.mjs`.

## 6. Plan text in five languages

- Languages: `en`, `de`, `es`, `ta`, `hi`. The plan's text language comes from the household's
  preferred language, and falls back to English for any other language.
- Every fixed string is in `packages/core/src/strings/<lang>.js` under one key. The test suite
  checks that every key exists in every language, that no value is empty, that no value is
  copied from English unless listed in `INTENTIONALLY_SAME` (with a reason), and that every
  language uses the same placeholders.
- `DEMO DATA` and `DRILL DATA` stay in English in every language, because the data markers and
  the validators check those labels.
- Names, numbers and clock times come from the data, never from the translation.
- Desk-written flags (for example "far on foot") and alert wording from the authority stay in
  the language the source wrote them. `docs/AFTER-JAN-11.md` lists this limit.
- `verify.js` blocks unsafe phrases in all five languages. Its list is checked by the tests.
- Non-English strings need native-speaker review before any real use. See `docs/AFTER-JAN-11.md`.

## 7. Plan pack (printable plan and offline pack)

`packages/core/src/pack.js` builds both outputs from one contract. The hub's export action
(Phase 4) calls it after the visitor confirms, because the pack contains household details.

- `planPackFiles({plan, household})` returns `{contract, html, json}`.
- The printable `html` is one self-contained page with no scripts and no outside files. All
  text is escaped. The page says when it was prepared and that it may be out of date.
- The `json` is the offline pack: the same contract, JSON.

Contract, version 1 (`kind: "lantern-plan-pack"`):

| Field | Meaning |
|---|---|
| `version`, `kind` | Contract version and kind |
| `language`, `timeZone` | Language of the text; the zone for times |
| `preparedAt`, `preparedAtText` | When the plan was made (ISO, and as text) |
| `notice` | "Prepared at ... This may be out of date. ..." |
| `drill` | `{label: "DRILL", scenario}` for drill plans, else `null` |
| `includesDemoData`, `includesDrillData` | Whether any DEMO or DRILL record is in the plan |
| `attribution` | Credits the plan must show, such as the OpenStreetMap notice |
| `emergencyNumber` | The local emergency number |
| `household` | `{people, worstMobility, powerDependent, pets}`; counts only, no names |
| `contacts` | Household contacts chosen for check-in: name, channel, value |
| `leaveBy` | `{status, at, atText, assumptions[], unknowns[]}`, or `null` |
| `destination` | `{name, distanceKm, flags[]}`, or `null` |
| `goBag` | Go-bag lines in the language |
| `sources` | `{name, kind, checkedAt, checkedAtText, verified}` |
| `textReview` | `{ language, status }` (`status` is `"unreviewed"`, `"reviewed"`, or `null` for `en`) |
| `alertText` | Origin and language tags for each alert's wording |
| `text` | The full deterministic plan text |

## 8. Attribution

OpenStreetMap data is ODbL. Wherever OpenStreetMap-derived data is shown, the credit is
shown with it: "© OpenStreetMap contributors (ODbL)" with a link to the copyright page.

- Desk facts carry `attribution` whenever a record or the coverage is OpenStreetMap. The
  readers derive it from the records, so a desk cannot drop it.
- The desk results pass `attribution` to the model and to the page.
- The desk pages show the credit under the intro text.
- The plan lists the credit under Sources and in `plan.attribution`, when an OpenStreetMap
  place is the chosen shelter or care point, or an alternative.
- The printable page and the offline pack carry the credit.

## 9. Demo records and their dates

Every record in `sites/*/data` with `source: "demo"` is named `DEMO DATA: ...`, and its
publisher says DEMO DATA. The build-time script `tools/refresh-demo-dates.mjs` sets those
records' `lastUpdated` dates before judging, spread over 2, 6, 18, 30 and 80 hours before the
run time, so freshness shows fresh, stale and very stale records. It never changes a community
or OpenStreetMap record, and it refuses a demo record without the label. Run it with
`npm run demo:dates -- --now <ISO time>`, then the gate.

## 10. Tools for community desks

- `sites/desk-template/tools/make-poster.mjs` (`npm run poster`): one printable poster per organisation in
  `sites/desk-template/config/orgs.json`, with the name, muster points, key contacts and a QR code to the desk
  URL. The QR code comes from the `qrcode` package (MIT, one dependency, SVG output). The
  tests decode every generated code with `jsqr` to confirm it scans back to its URL.
- `tools/validator/index.html`: a static page that checks a `shelters.json` or `care.json`
  file in the browser. It reads the schemas from `sites/*/data/*.schema.json` and applies the
  same record rules as the command-line checks. Nothing is sent anywhere. Problems are plain
  sentences that name the record and the field.

## 11. The hub (Phase 4, core)

`packages/core/src/hub.js` holds the hub's logic. The browser runtime calls it. The runtime site
itself is `sites/hub`: the network (`lantern_hub.hocon`), the thin entry (`site.js` → `app/hub.js` built from `frontend/`), and the actions (`site-actions.js`).

- **Vault.** The household is kept in a closure. The vault object has methods only. `disclose`
  is the only way data leaves: it returns a disclosure plan for one desk and one capability
  (`planDisclosure`). The model never receives the vault.
- **Coordinator.** Calls the desks directly, with no scout agents. Each call goes through the
  consent gate first: `expect(plan)`, then `onConsent` with the exact sentence. Only an allowed
  sentence produces a desk call. The desk's request is built from the disclosed fields only.
- **Budget.** Before every desk call the coordinator checks the time budget (90 s from the
  start of the turn), the desk-call budget (4) and the agent-call budget (24). A limit stops
  the call, and the state names the limit and the desk that was not called. A limit never
  turns into "no danger": the plan says which facts were not checked.
- **Mid-crisis re-check.** Uses the reserved desk call (hazard desk). Refused with its reason
  when no call is left.
- **Modes.** `byok`, `demo_proxy` and `deterministic`. The state holds the active mode and, when
  it differs from the one asked for, the reason. `demo_proxy` runs only while the proxy state is `live`. In any other state (`disabled`, `expired`, `budget_refused`, `unavailable`) the hub runs deterministic and shows that state (`docs/FRONTEND-CONTRACT.md`, section 3).
- **Drill.** A drill session asks the hazard desk for its drill fixture (`drill` in the request).
  The drill marker is in the state, the plan and the pack. Without drill mode, the reader refuses
  drill facts.
- **Hub actions.** `get_disclosure_view`, `compose_plan`, `save_plan`, `record_consent_receipt`
  (read or write, as in `effects.js`), `export_plan_pack` and `prepare_checkin_dispatch`
  (irreversible). The two irreversible actions call the visitor's `confirm` first.
- **Alert text and translation flags.** The plan state tags each alert's wording with its origin
  and language. It carries the review state of the plan language (`textReview`).

Transcripts (node, deterministic, screen-recordable):

- `node tests/leak/leak_test.mjs`: the leak test. Four channels, a malicious desk, and each refusal.
- `node tests/hub/scenario_counts.mjs`: the counts for a flood and a cyclone drill, and the
  budget limits in action.

Phase 5 (demo proxy) uses Otari only. Fallback, if the owner sets it up, is an Otari routing
policy on the account. Deterministic mode is the fallback when Otari is unavailable.

## 12. Gate

`node tools/gate.mjs` must pass before each phase commit. It runs:
1. type check (`tsc --checkJs`) and lint check (`biome lint --diagnostic-level=error`);
2. core tests, desk and hub tests, and tools tests (`node:test`, including frontend i18n parity);
3. `validate-registry`, `validate-shelters`, `validate-care`, `check-desk-privacy`, `tools/vendor.mjs --check`, frontend bundle freshness (`sites/hub/app/hub.js >= frontend/src`), `tools/gen-config.mjs --env local --check`, and `validateRegions` (`config/regions.json`);
4. headless Chrome runtime check (`tests/runtime/hazard_facts_check.mjs`) and validator/poster checks (`tests/browser/validator_and_poster_check.mjs`);
5. leak tests (Node transcript `tests/leak/leak_test.mjs` and Chrome `tests/leak/chrome_leak_test.mjs`) and one-click drill Chrome checks (flood and cyclone, `tests/hub/drill_start_check.mjs`);
6. live local sites: `build_network --check`, `check_partner` (including hub -> each desk), and official `conformance/check_site --local-site --scripted-only`;
7. secret scan (`tools/check-secrets.mjs`) over working tree and git history;
8. model context dry run (`tests/hub/otari_smoke.mjs --dry-run`).

## 13. Model mode label (one function)

`packages/core/src/mode.js`, `describeMode`, gives the label the hub shows. Its inputs are the real
state: whether the visitor set their own key, the demo proxy's state (from `GET /api/llm/status`),
whether the runtime's router is scripted, and the proxy's reason text. The label is chosen in this
order:

| Order | Condition | Mode | Real model? |
|---|---|---|---|
| 1 | the router is scripted (`engine.mockLLM`, or the test harness sets `window.LANTERN_ROUTER_SCRIPTED`) | `scripted` | no |
| 2 | the visitor has their own key | `byok` | yes |
| 3 | the demo proxy is `live` | `demo_proxy` | yes |
| 4 | the proxy is `unavailable`, or the page could not read its status | `unavailable` | no |
| 5 | anything else (`disabled`, `expired`, `budget_refused`, or nothing read) | `deterministic` | no |

No label contains the word "real". The tests check every combination of inputs, and check the hub's
page sources for "real LLM" and "real model". The page calls `currentMode()` for every label and for
the session's mode. The runtime's own badge ("real LLM", `runtime/ui.js`) is outside Lantern's code and
is not changed (see `docs/RECON.md`, section 13 for the other runtime findings).

## 14. Origins and deployment config

Each environment has one file: `config/environments/local.json` (localhost and 127.0.0.1) and
`config/environments/production.json` (the four Vercel domains). `tools/gen-config.mjs` writes, from one
file:

- the hub's manifest: `llm_router.base_url` and `allowed_peers` (the three desk origins);
- the hub's partner URLs, in `lantern_hub.hocon` and `lantern_hub.network.json`;
- `sites/hub/hub-config.json` (the desks the page calls);
- `config/registry.json` (each desk's origin);
- `vercel.json` in each site: CORS headers for each public JSON file, security headers (`X-Frame-Options: DENY` and `frame-ancestors 'none'` on top-level pages, CSP on `/runtime/sandbox-worker.js`, `nosniff`, `Referrer-Policy`), the build command, and the hub's rewrite for `/api/llm/*`.

`npm run config:check` fails when a committed file differs from the local file. The production build
(Vercel, `LANTERN_ENV=production`) writes the production values, and refuses to run while a production
origin is empty or not https. `tools/test/gen-config.test.mjs` checks that production output has no local
address. CORS on the desks' API routes stays in code (`Access-Control-Allow-Origin: *` on the public
reads), so no catch-all header rule duplicates it.

## 15. Storage for the DEMO records

Shelter holds and ground reports are stored in Upstash Redis (REST) using sorted-set keys with an
expiry of 2 hours (holds) and 6 hours (reports), pruned on write via `ZREMRANGEBYSCORE` and refreshed
via `EXPIRE`. Both `UPSTASH_REDIS_REST_*` and Vercel Marketplace `KV_REST_API_*` env vars are accepted
(via `packages/server-kit/env.js`). The hub LLM proxy (`sites/hub/api/llm.js`) also uses the same Redis/KV
REST pipeline for its shared budget counter (`INCR`/`TTL`/`EXPIRE`, with `DECR` rollback on transient
upstream failure), failing closed in production when unconfigured. Without credentials in non-production
environments, the shelter store runs in memory and responses include `storage: "memory-fallback"`. A store
that cannot be read is reported as "not shown", never as "none". The records stay DEMO data.