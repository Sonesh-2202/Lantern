# Submission: deliverables and status

Updated after live Vercel production deploy (21 Dec 2026). All four projects are live on Vercel with Deployment Protection disabled and Node.js 22.x:

| Site | Live production URL |
|---|---|
| Hub | `https://lantern-hub-one.vercel.app` |
| Hazard Desk | `https://lantern-hazard-desk.vercel.app` |
| Shelter Desk | `https://lantern-shelter-desk.vercel.app` |
| Care Desk | `https://lantern-care-desk.vercel.app` |

> **Deployment note:** Projects were deployed directly via Vercel CLI (`vercel deploy --prod`) without linking GitHub. Live verification results (21 Dec 2026):
> - `node tools/post-deploy-check.mjs`: **35/35 effective checks PASS** — 28/28 HTTP, manifest, CORS, API read, rewrite, and React mount checks pass (after updating `post-deploy-check.mjs` to look for `#lantern-root`), plus 4/4 official `check_site` (scripted, live origins) and 3/3 official `check_partner` (hub calling each desk from `https://lantern-hub-one.vercel.app`).
> - `node tools/cold-start-check.mjs --env production`: **PASS (0 failures)** — cold landing clean (`keys=["lantern-theme"]`), flood drill 2 consent cards + `DRILL`, cyclone drill 3 consent cards + `DRILL`, simulated `/api/llm/*` `503` fallback to `deterministic`/`unavailable`/`unreachable`, 0 console errors (after allowing non-loopback origins in `cold-start-check.mjs`'s `OnlineChromeLauncher`).
> - `npm run otari:smoke`: **PASS** — 0 canary values in model context, 1 model call, `6870 ms`, `635` tokens (`prompt 267`, `completion 368`).
> - **Pending for live demo proxy model:** `lantern-hub` currently serves deterministic mode (`status=unavailable`) because `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `OTARI_API_KEY` are not yet set in Vercel. Set those + an Otari dashboard spend cap and redeploy `lantern-hub` if you want the publisher-funded live model active in production.

The Devpost form's exact field wording is not stored in this repository. The table below maps every requirement from the challenge README (`agentic-web/README.md`, "What" / "Key principles" / "Check your submission") and the project deliverables to live files and verified evidence. Check each line against the Devpost form before submitting.

Status words: **Done** (built and verified), **Done, local only** (verified on this machine; not yet on a public URL), **Partial**, **Not run** (script ready; needs key or public URL), **Owner action** (manual step remaining), **Owner decision** (intentionally deferred/excluded).

## Recent commits (HEAD `742f48b`)

| Commit | Date | Summary |
|---|---|---|
| `742f48b` | 2026-12-20 | `chore(dev)`: single-command `npm run dev` to start hub and all three desks |
| `e62169f` | 2026-12-20 | `docs(submission)`: timed 110-second demo script and recording checklist ([`docs/DEMO-SCRIPT.md`](DEMO-SCRIPT.md)) |
| `524ae92` | 2026-12-20 | `fix(frontend)`: polish Ledger, schematic, runtime WCAG contrast, and EGM cold-read copy |
| `c49df96` | 2026-12-20 | `feat(frontend)`: React 19 + Lenis + GSAP Harbour Signal UI and restyled desks |
| `32393d5` | 2026-12-20 | `docs(design)`: `DESIGN.md` and three light/dark style tiles for Phase F1 gate |
| `9cd57e8` | 2026-12-20 | `docs(design)`: audited project-local design skills and conflict order |
| `6f97fea` | 2026-12-20 | `feat(hub)`: redact `compose_plan` text from model and split hub into two internal agents |
| `5a17c0c` | 2026-12-20 | `feat`: initialize lantern core, sites, and documentation workspace |

Full history continues through Phase 0–7 (`be152a7` .. `7d98cbc`).

## Devpost & challenge requirements

| Requirement | Where | Status | Evidence / what is missing |
|---|---|---|---|
| Public agent network `.json` describing capabilities | [`sites/hub/lantern_hub.network.json`](../sites/hub/lantern_hub.network.json), [`sites/hazard-desk/hazard_desk.network.json`](../sites/hazard-desk/hazard_desk.network.json), [`sites/shelter-desk/shelter_desk.network.json`](../sites/shelter-desk/shelter_desk.network.json), [`sites/care-desk/care_desk.network.json`](../sites/care-desk/care_desk.network.json) | Done | Live on all 4 Vercel origins; verified via `node tools/post-deploy-check.mjs`. |
| Browser runtime executing the network | `sites/*/runtime/` | Done | Vendored unchanged from `agentic-web`; lazy-loaded by hub after paint; live on all 4 origins. |
| Interactive user interface (Hub + 3 desks) | [`frontend/src/`](../frontend/src/), [`sites/hub/app/hub.js`](../sites/hub/app/hub.js), [`sites/hub/app/hub.css`](../sites/hub/app/hub.css), `sites/*-desk/index.html` | Done | React 19 + Vite + Lenis + GSAP Harbour Signal UI live across Hub and all three desks. Audit: [`docs/DESIGN-AUDIT.md`](DESIGN-AUDIT.md). |
| User LLM / BYOK configuration interface | `sites/hub/runtime/` (`#agent-app`), [`sites/hub/agent-manifest.json`](../sites/hub/agent-manifest.json) | Done | Runtime BYOK UI mounted inside `#agent-app`; `byok_router` points to Otari; publisher-funded proxy handles demo mode (currently `unavailable`/deterministic in prod until Upstash + `OTARI_API_KEY` are set). |
| Inter-site linking (hub calls independent desks) | [`sites/hub/lantern_hub.hocon`](../sites/hub/lantern_hub.hocon), [`sites/hub/agent-manifest.json`](../sites/hub/agent-manifest.json) | Done | Hub calls live Hazard, Shelter, and Care desks only after exact-sentence consent; `allowed_peers` generated from `config/environments/production.json`. |
| Conformance (`check_site`, scripted) | [`tools/post-deploy-check.mjs`](../tools/post-deploy-check.mjs) | Done | Live origins pass official `check_site` (scripted) for hub, hazard, shelter, and care. |
| Partner calls (`check_partner`) | [`tools/post-deploy-check.mjs`](../tools/post-deploy-check.mjs) | Done | Live hub passes `check_partner` against each live desk from `https://lantern-hub-one.vercel.app`. |
| Real-model conformance (`check_site` without `--scripted-only`) | [`tools/post-deploy-check.mjs`](../tools/post-deploy-check.mjs) | Not run | Optional live-model check; requires `OTARI_API_KEY` and Upstash Redis on `lantern-hub` (or BYOK key). |
| Public HTTPS URLs with CORS | [`docs/GO-LIVE-CHECKLIST.md`](GO-LIVE-CHECKLIST.md), [`config/environments/production.json`](../config/environments/production.json) | Done | All 4 Vercel projects deployed (Node 22.x, Deployment Protection off), CORS `"*"` verified on all public manifests. |
| Open-source repository & licence | [`LICENSE`](../LICENSE), [`README.md`](../README.md) | Done | MIT licence (Copyright 2026 Sonesh SK); vendored runtime retains Apache-2.0 (`runtime/LICENSE.txt`). |
| Demo video | [`docs/DEMO-SCRIPT.md`](DEMO-SCRIPT.md) | Owner action | Timed 110-second shot list and pre-recording checklist written; video file not yet recorded. |
| Screenshots | [`dist/devpost-screens/`](../dist/devpost-screens/) | Done | 11 PNG captures + [`qa-report.json`](../dist/devpost-screens/qa-report.json) (see table below). |
| Otari API usage & email match | [`tests/hub/otari_smoke.mjs`](../tests/hub/otari_smoke.mjs) | Done | `npm run otari:smoke` passed (21 Dec 2026): 0 canary hits, 1 call, 6870 ms, 635 tokens. Credits expire `2027-01-10T23:59:59Z`. |

## Front-end & pre-deploy audit (20 Dec 2026)

| Check | Result | Measured / evidence |
|---|---|---|
| Landing app JS (`app/hub.js`) | Measured | `446,460 B` raw (`446.5 KB`), `145,660 B` gzip (`145.7 KB` / `142.2 KiB`). Soft target `≤ 140 KB` gzip in [`docs/DESIGN-AUDIT.md`](DESIGN-AUDIT.md) is exceeded by `~5.7 KB` decimal (`~2.2 KiB`). |
| Landing CSS (`app/hub.css`) | PASS | `20,350 B` raw, `4,590 B` gzip (`20,561 B` transferred uncompressed). |
| Cold-load uncompressed JS breakdown (local `serve-local`) | Measured | App JS (`4 files`): `455,245 B`; core `/lib/*` (`37 files`): `352,690 B`; deferred `/runtime/*` (`32 files` post-paint): `406,586 B`. (`sites/hub/runtime/` total on disk: `2,016,478 B` across 39 files.) |
| Self-hosted fonts (`sites/hub/fonts/`) | PASS | On disk: `119,040 B` (7 `.woff2` files). Cold English load: **2 files, `25,218 B`** (`Atkinson Hyperlegible Next` 400+700 only). Tamil and Devanagari load lazily only when selected (`ta` / `hi`). |
| External host requests | PASS | 0 requests outside our 4 origins (`127.0.0.1:8794`, `localhost:8790`, `localhost:8792`, `localhost:8793`); 0 console errors. |
| Lenis + GSAP keyboard-only use | PASS | First Tab stop is `Skip to main content`; `14/14` sampled Tab stops show `3px solid` focus outline; `PageDown` scrolls (`scrollY 0 -> 640`) with Lenis active. |
| Find-in-page | PASS | 0 hidden/inert/`opacity:0`/`user-select:none` sections; `ariaHiddenSections: 0`; native `scrollIntoView` stays at `scrollY=2808` after `600 ms` with Lenis active. |
| `prefers-reduced-motion: reduce` | PASS | Lenis smooth class removed (`htmlClass: ""`), hero elements immediately `opacity: 1` / `transform: none`, `transition-duration: 1e-05s`, `scroll-behavior: auto`, anchor jump instant (`scrollY=2808`). |
| DOM canary scan (`richHousehold` via UI) | PASS | `0` canary hits across `#plan`, `#hub-cards`, `#ledger`, `document.body.innerText`, `receipts()`, and `modelContext()`. |
| Cold-start headless Chrome check (no key, no cookies) | PASS | [`tools/cold-start-check.mjs`](../tools/cold-start-check.mjs) `--env local`: landing clean (`keys=["lantern-theme"]`), flood drill 2 cards + `DRILL`, cyclone drill 3 cards + `DRILL`, simulated `/api/llm/*` `503` falls back to `sessionMode=deterministic` / `displayMode=unavailable` / `state=unreachable` and flood drill completes. |
| `axe-core` WCAG 2.2 AA | PASS | [`dist/devpost-screens/qa-report.json`](../dist/devpost-screens/qa-report.json): `0` violations across `desktopLight`, `desktopDark`, `hazard-desk`, `shelter-desk`, and `care-desk`. |
| Responsive overflow | PASS | `360/360` at `360 px`, `753/768` at `768 px` ([`qa-report.json`](../dist/devpost-screens/qa-report.json)). |
| Config generation from `production.json` | Partial (see note) | All 9 generated files (`agent-manifest.json`, `lantern_hub.hocon`, `lantern_hub.network.json`, `hub-config.json`, `config/registry.json`, 4× `vercel.json`) pass placeholder `https://` + custom `cors.publicRead` test ([`tools/test/gen-config.test.mjs`](../tools/test/gen-config.test.mjs)). **Gap:** `sites/hub/api/llm.js` and the three desk `api/*.js` handlers still emit hardcoded `Access-Control-Allow-Origin: "*"` in code, and `POST /api/llm/chat/completions` checks `Origin` against `Host` instead of a generated allowlist. |

## Devpost screenshots (`dist/devpost-screens/`)

All captures were produced by [`tests/browser/frontend_qa.mjs`](../tests/browser/frontend_qa.mjs) and verified against [`qa-report.json`](../dist/devpost-screens/qa-report.json).

| File | Size | Shows |
|---|---|---|
| [`01-landing-desktop-light.png`](../dist/devpost-screens/01-landing-desktop-light.png) | 107.8 KB | Desktop light hero, one-tap drill CTAs, local SVG schematic |
| [`01b-landing-desktop-light-full.png`](../dist/devpost-screens/01b-landing-desktop-light-full.png) | 403.2 KB | Full desktop light flow (landing, hub, ledger) |
| [`02-landing-desktop-dark.png`](../dist/devpost-screens/02-landing-desktop-dark.png) | 105.0 KB | Night / low-battery dark mode landing |
| [`03-landing-tablet-768.png`](../dist/devpost-screens/03-landing-tablet-768.png) | 99.6 KB | Tablet responsive check (`768 px`, no overflow) |
| [`04-landing-mobile-360.png`](../dist/devpost-screens/04-landing-mobile-360.png) | 52.6 KB | Mobile responsive check (`360 px`, no overflow) |
| [`05-consent-card.png`](../dist/devpost-screens/05-consent-card.png) | 102.9 KB | Full-sentence consent card (`Allow once` / `Decline`) |
| [`06-hub-plan-schematic.png`](../dist/devpost-screens/06-hub-plan-schematic.png) | 163.2 KB | Generated `DRILL` plan with `DEMO DATA` badges and local distance schematic |
| [`07-ledger.png`](../dist/devpost-screens/07-ledger.png) | 91.5 KB | Outbound ledger (`"What left your device"`) with timestamps & fields |
| [`08-hazard-desk.png`](../dist/devpost-screens/08-hazard-desk.png) | 91.8 KB | Restyled Lantern Hazard Desk |
| [`08-shelter-desk.png`](../dist/devpost-screens/08-shelter-desk.png) | 100.5 KB | Restyled Lantern Shelter Desk |
| [`08-care-desk.png`](../dist/devpost-screens/08-care-desk.png) | 102.4 KB | Restyled Lantern Care Desk |

## Lantern's own requirements

| Deliverable | Where | Status | Evidence / what is missing |
|---|---|---|---|
| Consent before any partner call | [`packages/core/src/consent.js`](../packages/core/src/consent.js), [`frontend/src/components/ConsentCard.jsx`](../frontend/src/components/ConsentCard.jsx) | Done | Chrome leak test + cold-start check: every call has a card and receipt; 0 calls without one. |
| No household value in desk request, model context, receipt, plan, or DOM | [`tests/leak/`](../tests/leak/), [`tests/leak/chrome_leak_test.mjs`](../tests/leak/chrome_leak_test.mjs) | Done | Node transcript, Chrome leak test, and pre-deploy DOM canary scan: 0 hits across all channels. |
| Malicious desk refused | [`tests/leak/fixtures/malicious-shelter-desk`](../tests/leak/fixtures/malicious-shelter-desk) | Done | Three attempts refused: two by the gate, one by runtime chain rule. |
| Shelter card minimal disclosure | [`packages/core/src/disclosure.js`](../packages/core/src/disclosure.js) | Done | `vehicle` and `person.languages` are not sent to the shelter desk (`person.languages` removed from profile). |
| Drill mode, one click (`flood`, `cyclone`) | [`packages/core/src/drill.js`](../packages/core/src/drill.js), [`tests/hub/drill_start_check.mjs`](../tests/hub/drill_start_check.mjs), [`tools/cold-start-check.mjs`](../tools/cold-start-check.mjs) | Done | Flood asks 2 cards, cyclone asks 3; both plans marked `DRILL`. |
| Redact `compose_plan` local distances from model + 2 internal hub agents | [`sites/hub/site-actions.js`](../sites/hub/site-actions.js), [`sites/hub/lantern_hub.hocon`](../sites/hub/lantern_hub.hocon) | Done | Commit `6f97fea`; `safeComposeResult` redacts plan text; `lantern_coordinator` + `plan_writer` split verified. |
| Turn budget per visitor message (4 desk, 24 agent, 90 s) | [`packages/core/src/hub.js`](../packages/core/src/hub.js) | Done | Covered by [`packages/core/test/hub.test.mjs`](../packages/core/test/hub.test.mjs). |
| One mode label from real state | [`packages/core/src/mode.js`](../packages/core/src/mode.js) | Done | Covered by [`packages/core/test/mode.test.mjs`](../packages/core/test/mode.test.mjs). |
| Demo proxy (Otari only) with deterministic 503 fallback | [`sites/hub/api/llm.js`](../sites/hub/api/llm.js), [`sites/hub/test/llm_proxy.test.mjs`](../sites/hub/test/llm_proxy.test.mjs) | Done, local only | 17 proxy tests pass (SSE, CSRF, OPTIONS, text/plain 503, fail-closed in production without Upstash); live `503` fallback verified in Chrome via `tools/cold-start-check.mjs`. No real Otari call made yet. |
| Shelter persistence (Upstash Redis with expiry) | [`sites/shelter-desk/server/store.js`](../sites/shelter-desk/server/store.js) | Done, needs env vars on deploy | Holds 2 h, reports 6 h; flagged `memory-fallback` without Upstash env vars. |
| Translations: `en`, `de`, `es`, `ta`, `hi` | [`packages/core/src/strings/`](../packages/core/src/strings/), [`frontend/src/i18n/`](../frontend/src/i18n/) | Done | `de`, `es`, `ta`, `hi` flagged **Unreviewed translation**; native-speaker review pending. |
| Printable plan and offline pack | [`packages/core/src/pack.js`](../packages/core/src/pack.js) | Done | Core tested; actual browser file download not yet manually verified in Chrome. |
| Desk template with poster & QR generator | [`sites/desk-template/`](../sites/desk-template/) | Done, local only | `validate-shelters`, `check-desk-privacy`, QR decode tests pass. |
| Browser validator for community desk files | [`tools/validator/`](../tools/validator/) | Done | Schema parity vs `ajv` and browser checks pass. |
| Secret scan (working tree + git history) | [`tools/check-secrets.mjs`](../tools/check-secrets.mjs) | Done | `npm run secrets` run in gate step 7. |
| Go-live & post-deploy scripts | [`docs/GO-LIVE-CHECKLIST.md`](GO-LIVE-CHECKLIST.md), [`tools/post-deploy-check.mjs`](../tools/post-deploy-check.mjs), [`tools/cold-start-check.mjs`](../tools/cold-start-check.mjs) | Ready | Ready to run immediately after Vercel projects and `production.json` are filled. |
| Sensor desk | — | Owner decision | Intentionally not built. |

## Known limits to state in the submission

- Turn budget (4 desk calls, 24 agent calls, 90 s) is per visitor message, matching the runtime.
- `LLM_PROXY_MAX_CALLS` is per serverless function instance (in-memory); Otari's account credit is the real spend cap.
- `sites/hub/api/llm.js` (`GET /api/llm/status`) and desk `api/*.js` public read handlers emit `Access-Control-Allow-Origin: "*"` in code; `POST /api/llm/chat/completions` checks `Origin` against the request `Host` header rather than a generated allowlist.
- Non-English translations (`de`, `es`, `ta`, `hi`) are unreviewed and flagged in the UI and exported plan packs.
- Curated shelter/care records inside showcase areas (Houston, Cologne, Chennai) are `DEMO DATA`; records outside are unverified live OpenStreetMap data (ODbL attributed).
- `sites/hub/api/llm.js` fails closed (`503` deterministic mode) in production when `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` are missing; the call counter itself is still per-instance in-memory, so an Otari dashboard spend cap is mandatory.
