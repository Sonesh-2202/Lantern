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
| Conformance (`check_site`, scripted) for each site | gate step 6 | Done, local only | PASS for hub, hazard, shelter and care. It skips the real model request (`--scripted-only`). |
| Partner calls checked (`check_partner`) | gate step 6 | Done, local only | The hub calls each desk; each desk passes `check_partner` from the hub's origin. |
| Real-model conformance (the request the checker skips) | `check_site` without `--scripted-only` | Not run | Needs a key, and the public URLs. |
| Public URLs for the hub and the desks | `docs/DEPLOY.md` | Not started | Phase 7. |
| Persistence for shelter holds and ground reports | `sites/shelter-desk/server/store.js` | Not started | The DEMO store lives in memory, per instance. Upstash is Phase 7. |

## Lantern's own requirements

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| Consent before any partner call | `packages/core/src/consent.js`, `sites/hub/hub-card.js` | Done | Chrome leak test: every call has a card and a receipt; 0 calls without one. |
| No household value in a desk request, a model context, a receipt or the plan | `tests/leak/`, `tests/leak/chrome_leak_test.mjs` | Done | Node transcript and Chrome run both: 0 canary hits in each of the four channels. |
| Malicious desk refused | `tests/leak/fixtures/malicious-shelter-desk` | Done | Three attempts refused: two by the gate, one by the runtime's chain rule. |
| Every real network request of the page recorded | `dist/leak-chrome/network.json` | Done | 261 requests; all to the hub, the three desks or the scripted model; no key outside the router's `Authorization`. |
| Shelter card: each field kept only if it changes the result | `packages/core/src/disclosure.js` | Done | `languages` and `vehicle` removed; the desk takes neither. Owner to decide on the profile field (`docs/DECISIONS.md`). |
| Drill mode, one click, cyclone and flood | `packages/core/src/drill.js`, `sites/hub/site.js`, `docs/FRONTEND-CONTRACT.md` | Done | `tests/hub/drill_start_check.mjs` passes for both: cards asked, plan marked DRILL. |
| Landing page data contract | `docs/FRONTEND-CONTRACT.md` | Done (contract) | The landing page is not in this repo. |
| 60-second guided tour data | `docs/FRONTEND-CONTRACT.md`, section 4 | Done (contract) | Six steps, 60 seconds, one drill action. |
| Translations: en, de, es, ta, hi | `packages/core/src/strings/` | Done | de, es, ta, hi are flagged unreviewed. Owner: native-speaker review. |
| Printable plan and offline pack | `packages/core/src/pack.js`, hub "Save the plan as a file" | Done | Core tested. The download is not tested in Chrome. |
| Posters and QR codes | `tools/make-poster.mjs` | Done | Tests decode every QR code. |
| Browser validator for community desk files | `tools/validator/` | Done | Browser checks pass. |
| Sensor desk | — | Owner decision | Phase 6 stretch. Not built, as the owner decided. |

## Model use (Otari)

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| Demo proxy, Otari only, one provider | `sites/hub/api/llm.js` | Done, local only | 12 proxy tests pass with a fake upstream. No real call has been made. |
| Degrades to deterministic with a state flag | `sites/hub/api/llm.js`, `GET /api/llm/status` | Done | States: `live`, `disabled`, `expired`, `budget_refused`, `unavailable`. |
| One real-model smoke test, sanitised context only | `tests/hub/otari_smoke.mjs` | Not run | No `OTARI_API_KEY` in this environment, and no `.env`. The context check passes (0 canary values). Run `npm run otari:smoke`. |
| Agent-call count, latency and cost of the real call | `npm run otari:smoke` | Not run | The script prints them. Cost is not in the API response; read it on the Otari usage page. |
| Otari usage matches the submission's email | — | Not run | Needs real calls on the account. |
| Otari friction log | `docs/OTARI-LOG.md` | Partial | Six rows. None reproduced yet, because no live call has been made. |
| Top-up of Otari credits (credits expire 10 Jan 2027) | `OTARI_CREDITS_EXPIRE` in `.env.example` | Owner decision | The proxy turns to deterministic mode on the date. |

## Public repository

| Deliverable | Where | Status | Evidence, and what is missing |
|---|---|---|---|
| MIT licence | `LICENSE` | Done | Copyright line "Lantern contributors". Owner to confirm the name. |
| README with a five-minute local run and an architecture overview | `README.md` | Done | The run steps were written from the commands that work here. |
| Secret scan that fails on a finding (history and working tree) | `tools/check-secrets.mjs`, `npm run secrets` | Done | Clean at this gate. Proven to fire on planted fakes in a temp repo. |
| Secret scan in the gate | `tools/gate.mjs` | Done | Step 7. |
| Git commit and push | — | Not started | Nothing is committed. The remote is `origin` (`Sonesh-2202/Lantern`). |
| Demo video or screenshots | — | Not started | Not in this repository. Check whether the DevPost form asks for one. |
| Deployment steps | `docs/DEPLOY.md` | Not started | Phase 7. |

## Known limits to state in the submission

- The hub's desk-call budget is per page session, not per message.
- The desks and hub run on `localhost` until deployed. On one machine, the hub runs on `127.0.0.1` so
  that the runtime's key cookie is not sent to the desks (`docs/DECISIONS.md`).
- The plan's care and shelter results come from DEMO data inside the showcase areas, and from live
  OpenStreetMap data elsewhere (unverified, and labelled).
- A live hazard read depends on the national feeds being reachable from the desk's server.
