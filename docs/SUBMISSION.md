# Submission: deliverables and status

Status at the Phase 4 gate (18 Dec 2026). Nothing is committed or pushed yet.

The DevPost form's own wording is not in this repository. This list is built from the challenge
README's "Check your submission" section (the conformance check every site must pass), and from the
deliverables the owner set in the phase plan. Check each line against the DevPost form before submitting.

Status words: **Done** (built and checked here), **Done, local only** (works on this machine; not yet on a
public address), **Partial**, **Not run** (written, but the check needs something not available here),
**Not started**, **Owner decision** (waiting for the owner).

## Agentic website and conformance

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| Hub: an open agentic website (network, page, runtime) | `sites/hub/` | Done, local only | Serves on `127.0.0.1:8794`. Not on a public address. |
| Hazard desk: an open agentic website | `sites/hazard-desk/` | Done, local only | `check_site` passes locally. |
| Shelter desk: an open agentic website | `sites/shelter-desk/` | Done, local only | `check_site` passes locally. |
| Care desk: an open agentic website | `sites/care-desk/` | Done, local only | `check_site` passes locally. |
| Conformance (`check_site`, scripted) for each site | gate step 6 | Done, local only | PASS for hub, hazard, shelter, care and desk-template. It skips the real model request (`--scripted-only`). |
| Partner calls checked (`check_partner`) | gate step 6 | Done, local only | The hub calls each desk; each desk passes `check_partner` from the hub's origin. |
| Real-model conformance (the request the checker skips) | `check_site` without `--scripted-only` | Not run | Needs a key, and the public URLs. |
| Public URLs for the hub and the desks | `docs/DEPLOY.md` | Owner action | Four Vercel projects to create (docs/DEPLOY.md, steps 1 to 4). The output of `tools/post-deploy-check.mjs` against those URLs goes here. |
| Persistence for shelter holds and ground reports | `sites/shelter-desk/server/store.js` | Done, needs the Upstash variables on deploy | Upstash Redis over REST, with an expiry on each record (holds 2 h, reports 6 h). Without the variables, an in-memory fallback that every answer flags. Tests: `sites/shelter-desk/test/store.test.mjs`. |

## Lantern's own requirements

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| Consent before any partner call | `packages/core/src/consent.js`, `sites/hub/hub-card.js` | Done | Chrome leak test: every call has a card and a receipt; 0 calls without one. |
| No household value in a desk request, a model context, a receipt or the plan | `tests/leak/`, `tests/leak/chrome_leak_test.mjs` | Done | Node transcript and Chrome run both: 0 canary hits in each of the four channels. |
| Malicious desk refused | `tests/leak/fixtures/malicious-shelter-desk` | Done | Three attempts refused: two by the gate, one by the runtime's chain rule. |
| Every real network request of the page recorded | `dist/leak-chrome/network.json` | Done | 261 requests; all to the hub, the three desks or the scripted model; no key outside the router's `Authorization`. |
| Shelter card: each field kept only if it changes the result | `packages/core/src/disclosure.js` | Done | `vehicle` and `languages` are not sent to the shelter desk. `person.languages` is removed from the profile, the policy and the tests. |
| Drill mode, one click, cyclone and flood | `packages/core/src/drill.js`, `sites/hub/site.js`, `docs/FRONTEND-CONTRACT.md` | Done | `tests/hub/drill_start_check.mjs` passes for both: cards asked, plan marked DRILL. |
| Landing page data contract | `docs/FRONTEND-CONTRACT.md` | Done (contract) | The landing page is not in this repo. |
| 60-second guided tour data | `docs/FRONTEND-CONTRACT.md`, section 4 | Done (contract) | Six steps, 60 seconds, one drill action. |
| Translations: en, de, es, ta, hi | `packages/core/src/strings/` | Done | de, es, ta, hi are flagged unreviewed. Owner: native-speaker review. |
| Printable plan and offline pack | `packages/core/src/pack.js`, hub "Save the plan as a file" | Done | Core tested. The download is not tested in Chrome. |
| Posters and QR codes | `sites/desk-template/tools/make-poster.mjs` | Done | Moved into the desk template. Tests decode every QR code. |
| Browser validator for community desk files | `tools/validator/` | Done | Browser checks pass. |
| Sensor desk | — | Owner decision | Not built, as the owner decided. |

## Model use (Otari)

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| Demo proxy, Otari only, one provider | `sites/hub/api/llm.js` | Done, local only | 16 proxy tests pass with a fake upstream (incl. SSE streaming, CSRF, OPTIONS, text/plain 503). No real call has been made. |
| Degrades to deterministic with a state flag | `sites/hub/api/llm.js`, `GET /api/llm/status` | Done | States: `live`, `disabled`, `expired`, `budget_refused`, `unavailable`. |
| One real-model smoke test, sanitised context only | `tests/hub/otari_smoke.mjs` | Not run | No `OTARI_API_KEY` in this environment, and no `.env`. The context check passes (0 canary values). Run `npm run otari:smoke`. |
| Agent-call count, latency and cost of the real call | `npm run otari:smoke` | Not run | The script prints them. Cost is not in the API response; read it on the Otari usage page. |
| Otari usage matches the submission's email | — | Not run | Needs real calls on the account. |
| Otari friction log | `docs/OTARI-LOG.md` | Partial | Seven Otari rows plus two runtime rows (nine total). None reproduced yet, because no live call has been made. |
| Top-up of Otari credits (credits expire 10 Jan 2027) | `OTARI_CREDITS_EXPIRE` in `.env.example` | Owner decision | The proxy turns to deterministic mode on the date. |

## Public repository

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| MIT licence | `LICENSE` | Done | Copyright (c) 2026 Sonesh SK. The vendored runtime keeps its Apache-2.0 licence (`runtime/LICENSE.txt`), credited in the README. |
| README with a five-minute local run and an architecture overview | `README.md` | Done | The run steps were written from the commands that work here. |
| Secret scan that fails on a finding (history and working tree) | `tools/check-secrets.mjs`, `npm run secrets` | Done | Clean at this gate. Proven to fire on planted fakes in a temp repo. |
| Secret scan in the gate | `tools/gate.mjs` | Done | Step 7. |
| Git commit and push | — | Owner action | Committed locally in logical chunks. Push to a new private repository: commands in the hand-off message. |
| Demo video or screenshots | — | Not started | Not in this repository. Check whether the DevPost form asks for one. |
| Deployment steps | `docs/DEPLOY.md` | Done | Written: one Vercel project per site, root directories, environment variables, the checks. Not yet run against real URLs. |

## Known limits to state in the submission

- The hub's budget (desk calls, agent calls and 90 s) is per visitor message, as the runtime's own limits are.
- Local runs use `localhost` for the desks and `127.0.0.1` for the hub, from `config/environments/local.json`. Production origins are set in `config/environments/production.json` once the Vercel projects exist. The hub runs on `127.0.0.1` locally so
  that the runtime's key cookie is not sent to the desks (`docs/DECISIONS.md`).
- The plan's care and shelter results come from DEMO data inside the showcase areas, and from live
  OpenStreetMap data elsewhere (unverified, and labelled).
- A live hazard read depends on the national feeds being reachable from the desk's server.

## Added at the owner's gate review

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| Turn budget per visitor message (4 desk calls, 24 agent calls, 90 s) | `packages/core/src/hub.js` (`beginTurn`) | Done | `packages/core/test/hub.test.mjs`, budget tests, including a second message after a full first plan that re-checks. |
| One mode label, from the real state, never "real" when the router is scripted | `packages/core/src/mode.js`, `sites/hub/site.js` | Done | `packages/core/test/mode.test.mjs` checks every combination of inputs. |
| One origin file per environment; generated manifests, allowed_peers, registry and CORS | `config/environments/`, `tools/gen-config.mjs` | Done | `npm run config:check`; `tools/test/gen-config.test.mjs`. Test fixtures still type local ports. |
| Desk template for one demo organisation, with the poster tool | `sites/desk-template/` | Done, local only | `validate-shelters`, `check-desk-privacy`, the poster tool, and the template's tests all pass. Not in the registry. Sensor desk not built. |
| Deploy skeleton and post-deploy check | `docs/DEPLOY.md`, `tools/post-deploy-check.mjs`, `vercel.json` in each site | Done, not run on real URLs | The check passes against local servers (31 of 31). It runs on the live URLs once the owner has created the projects. |
| Model and hub budget in the page's state | `sites/hub/site.js` | Done | The page starts a new budget at each message. |