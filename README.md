# Lantern

Lantern is a household crisis guide. It runs in the visitor's browser and is built from
independent agent "desks" and one hub. Official alerts are the source of truth: Lantern
supports official warnings and never replaces them.

Built for the Open Agentic Web Challenge. License: MIT (see `LICENSE`).

- Submission status, one line per deliverable: [`docs/SUBMISSION.md`](docs/SUBMISSION.md)
- Design rules and where each one is enforced: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Decisions taken with the owner, newest first: [`docs/DECISIONS.md`](docs/DECISIONS.md)
- The landing page contract, with the one-click drill: [`docs/FRONTEND-CONTRACT.md`](docs/FRONTEND-CONTRACT.md)

## Five-minute local run

You need Node.js 22 or newer, Google Chrome (for the browser checks), and the challenge repository
`agentic-web` in the folder next to this one (`../agentic-web`).

1. Install the dependencies (about 30 seconds):

   ```powershell
   npm install
   ```

2. Start the three desks and the hub. Each command runs in its own terminal and stays running.
   The ports come from `config/environments/local.json`. Change them there, then run `npm run config:gen -- --env local`.

   ```powershell
   npm run serve -- sites/hazard-desk --port 8790
   npm run serve -- sites/shelter-desk --port 8792
   npm run serve -- sites/care-desk --port 8793
   npm run serve -- sites/hub --port 8794
   ```

3. Open the hub at <http://127.0.0.1:8794/?drill=flood&start=1>. The drill starts by itself. It
   asks you for one card per desk: hazard, then shelter. Read each card and press **Allow once**.
   The plan that follows is marked `DRILL`, and it uses practice data only, not a live alert.

4. Try a second drill with `?drill=cyclone&start=1`. It also asks for the care desk.

5. Check that the code is sound, with no browser needed (about 1 minute):

   ```powershell
   npm test
   ```

The hub shows its model mode at the top of the page. It is one of: demo model on, your own key, rules
only (the demo model is off, out of credit or out of budget), model unreachable, or a scripted test
router. One function, `describeMode` in `packages/core/src/mode.js`, makes that label from the real
state. Without a key and with the demo model off, the state is rules only, with no model call. That is the
normal local state.

### To use the demo model

Copy `.env.example` to `.env` and set `OTARI_API_KEY`. Restart the hub's server. The state becomes
`live`, and the assistant on the page answers through the proxy (`sites/hub/api/llm.js`). Keep the key
in `.env` only. `.env` is git-ignored, and `npm run secrets` checks the repository.

### Full gate, before a commit

```powershell
npm run gate
```

The gate runs, in order: the type check; the core, desk, hub and tools tests; the data and registry
checks; the browser checks in headless Chrome; the leak tests (a node transcript, and a Chrome run with
the live desks and a malicious desk); each live site with `build_network --check`, `check_partner` and the
official `check_site`; the hub's check of each desk it calls; the secret scan; and the model context check.
It exits 1 if any step fails. Add `--skip-chrome` to skip the Chrome steps on a machine without Chrome.

If Chrome is not on the default path, set it once:

```powershell
setx CHROME_PATH "C:\Program Files\Google\Chrome\Application\chrome.exe"
```

Open a new terminal after `setx`.

## Architecture

```
          landing page (separate, see docs/FRONTEND-CONTRACT.md)
                       |  links, and GET /api/llm/status
                       v
  +-------------------- hub (sites/hub) -------------------------------+
  |  React UI (frontend/ -> app/hub.js) -> ConsentCard -> onConsent    |
  |        |                                              |            |
  |        v                                              v            |
  |  core: vault, consent gate, budget, plan (packages/core) <- runtime|
  |        |                                        (agentic-web)      |
  |        |  demo proxy: /api/llm/chat/completions -> Otari / Nebius  |
  +--------|-----------------------------------------------------------+
           | one card per call, sentence exact, gate allows once
   +-------+---------+------------------+
   v                 v                  v
 hazard desk      shelter desk        care desk      (sites/*-desk, each one static site
 official alerts  curated + OSM       curated + OSM   with one serverless API in api/)
```

- **Desks** read public data and return facts as private context (`hazard_facts`, `shelter_facts`,
  `care_facts`). A desk receives nothing from the hub except the exact sentence of one request.
- **The hub** is the only place a household exists. Its vault is a closure, and data leaves only as a
  sentence from `planDisclosure`. The consent gate (`packages/core/src/consent.js`) allows a partner
  call only when the request text equals a sentence the hub prepared, once, after the visitor agrees. It
  declines everything else without asking, and records each decision.
- **Modes:** `byok` (the visitor's own key), `demo_proxy` (Otari through the proxy, while its state is
  `live`), and `deterministic` (rules only, the fallback in every other case). The active mode and the
  reason are in the page's state.
- **Budget:** at most 3 desk calls for the first plan, and 1 reserved for a mid-crisis re-check.
  The sensor desk is not built yet and its call waits.
- **Privacy:** nothing about the household reaches a model except the triage terms, plan codes and the
  allowed sentences. The leak tests check four channels for canary values, in node and in Chrome.
- **Official alerts** come from the national warning services (CAP feeds) and are re-verified by the hub
  against the WMO register. A desk's own verdict is ignored.

Each shared rule is enforced in code and has a test. `docs/ARCHITECTURE.md` lists each one with its
file, and the gate runs those tests.

## Folder layout

- `packages/core/`: the domain logic (pure JavaScript, no I/O). Copied into each site by `tools/vendor.mjs`.
- `packages/server-kit/`: shared serverless helpers (`env.js`, `http.js`, `overpass.js`, `store.js`) vendored into each site's `server-kit/`.
- `frontend/`: React 19 + Vite 6 + GSAP + Lenis hub UI source (modular `hooks/`, `services/`, `components/`, `i18n/`, and `styles/`), built into `sites/hub/app/{hub.js,hub.css}` via `npm run build:frontend`.
- `sites/hub/`: the hub: network, page (`site.js` → `app/hub.js`), actions and the demo model proxy.
- `sites/hazard-desk/`, `sites/shelter-desk/`, `sites/care-desk/`: the desks.
- `config/`: the registry of desks, the regions and official feeds, and `config/environments/` (one file per environment: every desk and hub origin).
- `tests/`: the leak tests, the hub's transcripts, the Chrome checks and the model smoke test.
- `tools/`: the gate, the local server (`serve-local.mjs`), the vendoring tool, the secret scan,
  the config generator (`gen-config.mjs`), the post-deploy check (`post-deploy-check.mjs`) and the
  browser validator for community desk files.
- `sites/desk-template/`: a complete community desk for one demo organisation, with its poster tool
  (`tools/make-poster.mjs`) and org config. Not in the registry, so the hub does not call it.
- `docs/`: the architecture, the decisions, the submission list, the landing page contract, and the
  Otari log.

`lib/`, `runtime/` and `data/` inside each site are copies. Never edit them: `npm run vendor` replaces
them, and the gate fails if a copy differs from its source.

## Limits, stated plainly

- The demo proxy is a single Otari account. When its credit is gone, the page runs in deterministic mode.
- The hub's budget (4 desk calls, 24 agent calls and 90 s) is per visitor message. Each new message
  starts a new count, as the browser runtime does. A reload or a new household starts a new session.
- The local run uses `localhost` for the desks and `127.0.0.1` for the hub, from
  `config/environments/local.json`. Production origins come from `config/environments/production.json`, which
  is filled in once the four Vercel projects exist (`docs/DEPLOY.md`).
- Records marked DEMO DATA are fictional. Practice runs use DRILL data. Neither is a real warning.
- Non-English plan text (de, es, ta, hi) is flagged unreviewed until a native speaker checks it.

## Other commands

| Command | What it does |
|---|---|
| `npm run serve -- <folder> --port <n>` | Serves a site with its API, as a live local site |
| `npm run dev` | Starts all four sites from `config/environments/local.json` and rebuilds `frontend/` if stale |
| `npm run build:frontend` | Builds `frontend/` into `sites/hub/app/{hub.js,hub.css}` |
| `npm run lint` | Runs Biome lint across core, server-kit, site APIs, frontend, and tools |
| `npm test` | Core, desk, hub and tools tests (no browser) |
| `npm run gate` | The full gate (see above) |
| `npm run leak:chrome` | The leak test in Chrome, on its own |
| `npm run otari:dry-run` | Builds the hub's model context and checks it, with no call |
| `npm run otari:smoke` | One real model call through Otari (needs `OTARI_API_KEY`) |
| `npm run secrets` | Scans the working tree and git history for secrets |
| `npm run poster` | Printable posters for each organisation in `sites/desk-template/config/orgs.json` |
| `npm run config:gen -- --env <local or production>` | Writes every desk and hub origin, and the values that depend on them, from the environment file |
| `npm run config:check` | Fails if a generated file no longer matches the local environment file |
| `node tools/post-deploy-check.mjs` | Checks the live production sites: manifests, network files, CORS, desk reads, the hub, drill links, and the official checks |
| `npm run demo:dates` | Refreshes the DEMO record dates before a judging run |
| `npm run vendor` | Copies the shared code and the runtime into each site |

## Licence and credits

Lantern's own code and text are MIT licensed (see `LICENSE`, copyright Sonesh SK).

The browser runtime in each `runtime/` folder is vendored, unchanged, from the challenge
repository `agentic-web`. It is licensed under the Apache License 2.0. Each copy keeps its
`runtime/LICENSE.txt`. The vendored code has no NOTICE file, and none is added here.

Other third-party code:

- `jsqr` (Apache License 2.0) and `typescript` (Apache License 2.0), development only.
- `qrcode` (MIT) and `ajv` (MIT), used by the tools and tests.
- OpenStreetMap data (ODbL): see the attribution rules in `docs/ARCHITECTURE.md`, section 8.

## Publishing

`PUBLISHING.md` explains how a community desk is built from the template and how the validator checks its
files. Deployment is in `docs/DEPLOY.md`: four Vercel projects, one per site, and the checks to run after.

