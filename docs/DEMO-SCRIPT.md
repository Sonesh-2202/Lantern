# Lantern — 110-Second Demo Script & Recording Checklist

Timed shot list using the **real Lantern UI** (React + Harbour Signal, branch `frontend`). Every action runs live in the browser against real local desks or real recorded receipts. Do **not** fake consent answers or desk responses.

## Timed Shot List (110 seconds total)

| Time | Duration | Screen / Action | Voiceover (plain, direct) |
|---|---|---|---|
| **0:00–0:12** | 12 s | **Landing (`01-landing-desktop-light.png`)**: show hero headline, official-alerts notice, mode badge, and local SVG schematic (no map tiles). | *"Lantern builds a calm household crisis plan in your browser from three independent agent desks. Official alerts stay the source of truth."* |
| **0:12–0:24** | 12 s | **One-tap drill**: click **`Run a 30-second drill`**. Lenis scrolls smoothly into the Hub with the flood drill scenario pre-filled. | *"A stranger can test it in one tap. This starts a flood drill with a fictional household and DRILL data — zero live alerts read."* |
| **0:24–0:44** | 20 s | **Consent card (`05-consent-card.png`)**: pause on **Lantern Hazard Desk** card. Highlight full quoted sentence, `The desk receives`, and `Kept on this device`. Click **`Allow once`**. | *"Nothing leaves the device silently. Lantern renders its own consent card with the full request sentence, what the desk receives, and what stays in the local vault."* |
| **0:44–1:02** | 18 s | **Second consent card + live activity**: pause briefly on **Lantern Shelter Desk** card (show `area_cell`, `party_size`, `access_need`, `medical_power` — vehicle withheld). Click **`Allow once`**. Watch the Turn Budget bar update (`2/4`, re-check reserved). | *"The shelter desk receives only the coarse geohash-5 cell and access needs. Exact coordinates, names, contacts, and vehicle ownership never leave the vault."* |
| **1:02–1:22** | 20 s | **Plan & SVG schematic (`06-hub-plan-schematic.png`)**: show `DRILL` / `DEMO DATA` / `Unverified source` badges, step-by-step plan, leave-by estimate, assumptions, sources, and local SVG schematic (zero map tiles). Briefly show Dark Mode toggle for night/low-battery use. | *"Distances are calculated locally on this device and never returned to the model. Every plan shows its assumptions, source timestamps, and night-friendly dark mode."* |
| **1:22–1:36** | 14 s | **Ledger (`07-ledger.png`)**: scroll to **"What left your device"**. Show exact timestamps, `allowed` decisions, quoted sentences, and exact shared field names. | *"Everything that left the browser appears here in a readable ledger — exact sentences, exact fields, and every consent decision."* |
| **1:36–1:50** | 14 s | **Publish a desk + Shelter Desk (`08-shelter-desk.png`)**: jump to **"Publish your own desk in 5 minutes"** poster sample, then show the matching **Lantern Shelter Desk** page with `DEMO DATA`, publisher, verification, and ODbL credit. | *"Schools, housing societies, and factories can publish their own desk in five minutes from one template and validate it locally. Lantern: calm, private, verifiable."* |

## Pre-Recording Checklist

- [ ] Start all four local sites from repo root (separate terminals or helper script):
  - `node tools/serve-local.mjs sites/hazard-desk --port 8790 --host localhost`
  - `node tools/serve-local.mjs sites/shelter-desk --port 8792 --host localhost`
  - `node tools/serve-local.mjs sites/care-desk --port 8793 --host localhost`
  - `node tools/serve-local.mjs sites/hub --port 8794 --host 127.0.0.1`
- [ ] Run in a **clean browser profile** (incognito window, zero extensions, zero prior `localStorage` BYOK keys).
- [ ] Collapse the runtime's **`Developer`** toggle inside `#agent-app` so no dev badges clutter the shot.
- [ ] Set browser viewport to **1280 × 720** (or **1280 × 800**) at **100% zoom** (or **110%** for extra readability on mobile viewers).
- [ ] Clear any previous session's consent cards by refreshing `http://127.0.0.1:8794/` before hitting record.
- [ ] Verify the **mode badge** accurately reflects your recording state (`deterministic` rules-only, or `demo_proxy` if live).
- [ ] Confirm **zero console errors** and **no unexpected host** in DevTools Network tab during rehearsal.
- [ ] Optional: keep **Light Mode** for main walkthrough and toggle **Dark Mode** once (around `1:18`) to show low-battery night design.
- [ ] Do **not** cut or speed up the consent-card click — judges specifically want to see explicit human approval.

## Devpost Screenshot Set (`dist/devpost-screens/`)

| File | Shows |
|---|---|
| `01-landing-desktop-light.png` | Landing hero, one-tap drill CTAs, local SVG schematic, receipt replay header |
| `01b-landing-desktop-light-full.png` | Full landing, hub, and ledger flow |
| `02-landing-desktop-dark.png` | Night / low-battery dark mode landing |
| `03-landing-tablet-768.png` | Tablet responsive check (768 px, zero overflow) |
| `04-landing-mobile-360.png` | Mobile-first responsive check (360 px, zero overflow) |
| `05-consent-card.png` | Lantern's full-sentence consent card (`Allow once` / `Decline`) |
| `06-hub-plan-schematic.png` | Generated `DRILL` plan with `DEMO DATA` badges and local distance |
| `07-ledger.png` | `"What left your device"` outbound ledger with timestamps & shared fields |
| `08-hazard-desk.png` / `08-shelter-desk.png` / `08-care-desk.png` | Consistent Harbour Signal identity across all three desks |
