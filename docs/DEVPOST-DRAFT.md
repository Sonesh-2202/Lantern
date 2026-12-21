# Devpost Submission Draft — Lantern

Copy-paste ready draft matching the verified live deployment (21 Dec 2026) and [SUBMISSION.md](SUBMISSION.md). Double-check every field against the live Devpost form before clicking Submit.

---

## Project Title
**Lantern**

## Tagline / Elevator Pitch
A calm, browser-only household crisis guide built from three independent agent desks — where nothing leaves your device without your exact-sentence consent.

## Links
- **Live Demo (Hub):** `https://lantern-hub-one.vercel.app`
- **One-Click Flood Drill:** `https://lantern-hub-one.vercel.app/?drill=flood&start=1`
- **One-Click Cyclone Drill:** `https://lantern-hub-one.vercel.app/?drill=cyclone&start=1`
- **Hazard Desk:** `https://lantern-hazard-desk.vercel.app`
- **Shelter Desk:** `https://lantern-shelter-desk.vercel.app`
- **Care Desk:** `https://lantern-care-desk.vercel.app`
- **GitHub Repository:** `https://github.com/Sonesh-2202/Lantern`
- **License:** MIT (`LICENSE`); vendored runtime retains Apache-2.0 (`runtime/LICENSE.txt`)
- **Demo Video:** *(record 110-second video using `docs/DEMO-SCRIPT.md` and paste URL here)*
- **Screenshots:** `dist/devpost-screens/` (11 PNG captures)

---

## Inspiration
During floods, cyclones, and power outages, households juggle conflicting alert pages, outdated shelter lists, and high-stress forms — often on slow phones and low batteries. Most "AI assistant" approaches make this worse by asking people to paste private household details (names, medical devices, addresses, contacts) into a central cloud model.

We built **Lantern** to flip that model: a household crisis plan assembled **inside the browser** from independent, public agent desks, where **official alerts remain the source of truth** and **nothing leaves the device silently**.

## What it does
- **Coordinates 3 independent agent desks from 1 browser hub:**
  - **Hazard Desk** (`hazard_desk`): reads public official alerts (CAP feeds), flood outlook, and recent earthquakes.
  - **Shelter Desk** (`shelter_desk`): serves curated `DEMO DATA` and unverified OpenStreetMap shelter records (ODbL attributed).
  - **Care Desk** (`care_desk`): finds hospitals, pharmacies, and power backup near a coarse geohash-5 cell.
- **Exact-sentence consent gate before every partner call:** Every outbound desk request renders a full-sentence consent card showing what the desk receives and what stays in the local vault (`Allow once` / `Decline`).
- **One-click drill mode (`flood` and `cyclone`):** Anyone can test the full multi-agent flow in 30 seconds with a fictional household and `DRILL`-badged data — zero live alerts required.
- **Local-only privacy vault & outbound ledger:** Exact coordinates, names, contacts, and vehicle ownership never leave the vault. A readable ledger (`"What left your device"`) records every consent decision, timestamp, and shared field name.
- **Works with or without an LLM:** Supports BYOK (Otari), an optional publisher-funded demo proxy, and a **deterministic rules-only fallback** when no key or proxy is available.
- **Accessible, mobile-first Harbour Signal UI:** React 19 + Lenis + GSAP, self-hosted `Atkinson Hyperlegible Next`, light & night/low-battery dark modes, `0` `axe-core` WCAG 2.2 AA violations, and 5 languages (`en`, `de`, `es`, `ta`, `hi`).
- **Publish your own desk in 5 minutes:** Community template (`sites/desk-template`) with browser validator (`tools/validator/`) and printable QR poster generator.

## How we built it
- **Open Agentic Web runtime:** Vendored unchanged under `sites/*/runtime/` across the hub and all three desks, with generated `.network.json`, `agent-manifest.json`, and `allowed_peers`.
- **Two-agent hub split:** `lantern_coordinator` and `plan_writer` with redacted `compose_plan` output so local distance calculations never return to the model.
- **Privacy & security verification:** Node transcript leak tests, headless Chrome leak tests against live + malicious desks (3 malicious attempts refused), secret scanning across working tree and git history, and DOM canary scans (`0` hits).
- **Frontend:** React 19, Vite, Lenis, GSAP, self-hosted `.woff2` fonts (English cold load: 2 files, `25.2 KB`; Tamil/Devanagari lazy-loaded).
- **Hosting:** 4 independent Vercel projects (Node.js 22.x, Deployment Protection off, CORS `*` on public manifests) with config generated from `config/environments/production.json`.

## Challenges we ran into
- **Preventing silent leakage in multi-agent flows:** Ensuring neither `sly_data`, household canary values, nor local distances leak through desk requests, model context, receipts, plans, or DOM — even when interacting with a malicious desk.
- **Keeping the hub usable without an API key or cookies:** Building a single truthful mode label (`describeMode`) and graceful deterministic fallback on HTTP `503` proxy failures.
- **Live deployment verification:** Running `post-deploy-check.mjs` and `cold-start-check.mjs` against real Vercel origins caught two subtle script issues (checking for `#hub-status` instead of React's `#lantern-root`, and reusing the offline `ChromeLauncher` for non-loopback HTTPS URLs).

## Accomplishments we're proud of
- **35/35 live verification checks passing** on production Vercel origins: 28/28 HTTP/manifest/CORS/read/rewrite/mount checks, 4/4 official `check_site` (scripted), and 3/3 official `check_partner`.
- **Live headless Chrome cold-start check passing (0 failures)** across cold landing, flood drill, cyclone drill, and simulated `503` deterministic fallback with `0` console errors.
- **Real Otari smoke test passing** (`npm run otari:smoke`): `0` canary values in model context, 1 model call, `6870 ms`, `635` tokens.
- **0 `axe-core` WCAG 2.2 AA violations** across desktop light, desktop dark, and all three desks, with zero overflow at `360 px` and `768 px`.
- **0 secrets in working tree or git history.**

## What we learned
- Explicit human consent at the exact-sentence level turns multi-agent privacy from a policy paragraph into something a stressed user can actually inspect and trust in seconds.
- Running full end-to-end verification against live HTTPS origins immediately surfaces assumptions hidden by local loopback tests.

## What's next
- Enable live demo proxy mode on `lantern-hub` by adding Upstash Redis + `OTARI_API_KEY` (with a hard Otari dashboard spend cap) and Upstash persistence on `lantern-shelter-desk`.
- Tighten CORS headers inside serverless `api/*.js` handlers and check `POST /api/llm/chat/completions` `Origin` against a generated allowlist.
- Native-speaker review for `de`, `es`, `ta`, and `hi` translations.
- Build the optional **Sensor Desk** once community sensor feeds are available.

## Known limits (disclosed for transparency)
- **Production model mode:** `lantern-hub` currently serves deterministic rules-only mode (`status=unavailable`) until Upstash Redis and `OTARI_API_KEY` are configured in Vercel.
- **Turn budget:** 4 desk calls, 24 agent calls, and 90 s per visitor message (matching the runtime).
- **Rate limit counter:** `LLM_PROXY_MAX_CALLS` is per serverless instance (in-memory); an Otari account credit cap is the real spend cap.
- **CORS in handlers:** Public read handlers (`sites/hub/api/llm.js`, desk `api/*.js`) emit `Access-Control-Allow-Origin: "*"` in code; `POST /api/llm/chat/completions` checks `Origin` against `Host`.
- **Translations:** `de`, `es`, `ta`, and `hi` are marked *Unreviewed translation* in the UI and exported plan packs.
- **Data provenance:** Showcase records (Houston, Cologne, Chennai) are clearly marked `DEMO DATA`; records outside are unverified live OpenStreetMap data (ODbL attributed).

## Built With (Devpost Tags)
`javascript` `react` `vite` `node.js` `vercel` `open-agentic-web` `multi-agent` `privacy-first` `accessibility` `wcag` `lenis` `gsap` `otari` `upstash` `redis`
