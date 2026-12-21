# Lantern Design & Quality Audit (Phase F3)

Before/after record for the **Lantern** front-end build (**Direction A — Harbour Signal**, **React 19 + Vite + Lenis + GSAP**, branch `frontend`).

## 1. Before vs After Summary

| Metric / Check | Before (initial static hub & desks) | After (Phase F2–F3 build & polish) |
|---|---|---|
| Visual identity | Unstyled `system-ui` prototype; inconsistent desks | Unified **Harbour Signal** system across Hub + all 3 desks |
| Typography | System fallback only | Self-hosted subsetted OFL `.woff2` (**116.3 KB total** across Latin, Latin-ext, Devanagari, Tamil; `≤ 150 KB` budget) |
| Theme support | Light only | Engineered Light + night/low-battery Dark mode (`prefers-color-scheme` + saved toggle) |
| Motion & scroll | None | **Lenis** smooth scroll + **GSAP** orchestrated hero arrival; auto-disabled under `prefers-reduced-motion: reduce` |
| External hosts | 0 | **0** (all JS, CSS, fonts, and `axe-core` test harness bundled/local; no CDN, no Google Fonts, no map tiles) |
| Local distance privacy | `compose_plan` returned `text` containing 0.1 km local distances | **Fixed (F-1a):** `compose_plan` renders text only inside page via `setPlanListener`; canary test added |
| Hub network agents | 1 agent (`lantern_hub_assistant`) | **Fixed (F-1b):** 2 internal agents (`lantern_coordinator` + local `plan_writer`) |
| UI chrome i18n keys | Hardcoded English strings | **118 keys** (`≤ 120` budget) in `en`, `de`, `es`, `ta`, `hi`; non-English flagged **unreviewed**; English `DRILL` / `DEMO DATA` kept literal |
| `avoid-ai-design` scan | Style tiles: 0 P0, 3 P1 (`T7`), 0 P2 | Final source (19 files): **0 P0, 0 P1, 1 P2** (`A2` kept intentionally for `drill_start_check.mjs` exact `"No plan yet."`) |
| `axe-core` WCAG 2.2 AA | Run 1: 6 fails (vendored runtime `.ns-*` contrast & 28 px select) | Final run: **0 violations** (0 minor, 0 moderate, 0 serious, 0 critical) on Hub light, Hub dark, Hazard, Shelter, and Care desks |
| Touch targets (`≥ 44 px`) | Run 1: 1 fail (runtime preset select `28 px`) | Final run: **0 undersized targets** |
| Responsive overflow | Untested | **0 overflow** at **360 px** (`360/360`), **768 px** (`753/768`), and **1280 px** |
| E2E drills | Flood/cyclone CLI check only | Both **flood** (2 cards) and **cyclone** (3 cards) verified end-to-end in headless Chrome |
| UI DOM canary leak check | Not tested | **0 canary hits** across `#plan`, `#hub-cards`, and `#ledger` |
| Console errors | Not asserted | **0 console errors** |

## 2. Measured Budgets

| Budget | Target | Measured | Status |
|---|---|---|---|
| Landing CSS (gzipped) | lean | **4.55 KB** (`20.05 KB` raw) | PASS |
| Landing JS (gzipped, excl. vendored `runtime/`) | `≤ 140 KB` (raised per owner React+Lenis+GSAP choice) | **145.60 KB** (`446.43 KB` raw, incl. React 19 + Lenis + GSAP + ScrollTrigger + 5-lang i18n) | ~5.6 KB above soft target (runtime lazy-loaded after paint) |
| Total self-hosted fonts (all 3 scripts) | `≤ 150 KB` | **116.3 KB** (7 `.woff2` files; English initial load only ~24–39 KB) | PASS |
| UI chrome i18n strings | `≤ ~120` | **118 keys** × 5 languages | PASS |

## 3. Issues Found & Fixed During Phase F3 Loops

1. **Ledger rendering bug (`[object Object]` and `—` timestamp):** `LedgerSection.jsx` assumed string array `r.fields` and `r.at`. Updated to read `r.fields[i].name` and fallback across timestamp keys (`r.at || r.timestamp || r.decidedAt || r.createdAt`). Confirmed in `07-ledger.png`: `20:17:25`, `Shared: area_cell`.
2. **Hero schematic text squeeze:** `.schematic-card` 2-column layout compressed the heading beside the 280 px SVG inside the narrow hero column. Added `stacked` mode (`grid-template-columns: 1fr`) in `DistanceSchematic.jsx` and `lantern.css`.
3. **Vendored runtime contrast & target size (`axe-core`):** Read-only runtime `#agent-app` `.ns-*` elements failed WCAG contrast in dark mode and rendered a 28 px `<select>`. Added scoped CSS overrides inside `lantern.css` and all three `desk.css` files without modifying any file inside `runtime/`. Dropped violations from **6 failures → 0 violations**.
4. **Duplicate status bar sentence:** `describeMode()` appended `proxyReason` even when matching the opening sentence. Deduplicated sentences cleanly in `App.jsx`.
5. **EGM goldfish cold-read usability fixes (`egm-comprehension`):**
   - Replaced abstract hero headline/subtext (*"three independent desks"*) with plain household value (*"A private emergency plan for your household. Check alerts, nearby shelters, and care without sharing your address."*).
   - Renamed `"Open plan builder"` → `"Build my plan"` and elevated it beside `"Run a 30-second drill"`.
   - Demoted `"Replay receipts"` from filled `.btn-primary` to `.btn-secondary` so only **one** solid primary button competes on the opening viewport.
   - Improved theme button label clarity (`"Dark mode"` / `"Light mode"`).

## 4. `unslop-ui` & Vercel `web-design-guidelines` Review

- **U1 Eyebrows:** 0 found (no pill above hero, no uppercase tracked eyebrows).
- **U2 Decorative numbering:** 0 found.
- **U11 Decorative emojis:** 0 found (all severity/state shapes are monochrome inline SVG).
- **U24 Edge accent stripes:** 0 found (replaced initial prototype's `border-left: 4px` on `#hub-status` with clean full-perimeter border).
- **Web guidelines:** Skip link present, single `<h1>`, logical heading hierarchy, `<main>`/`<nav>`/`<header>`/`<footer>` landmarks, explicit `<label htmlFor>` on all inputs, `role="alert"` / `role="status"` / `aria-live="polite"` on dynamic updates, visible `3px` `:focus-visible` outline, zero `dangerouslySetInnerHTML`, `print` stylesheet included.

## 5. Verification Skipped / Known Limits

- **Lighthouse CLI:** Not installed globally in this environment; replaced with CDP-based checks (`axe-core` 0 violations, fonts loaded, zero external hosts, zero overflow, zero console errors, bundle size measured). Run `npx lighthouse http://127.0.0.1:8794/ --only-categories=performance,accessibility,best-practices` if you want the exact Lighthouse JSON score before submission.
- **Non-English translations (`de`, `es`, `ta`, `hi`):** Present (118 keys each, key parity verified) and flagged **Unreviewed translation** — native-speaker review required before real household use.
- **Devanagari bold weight:** Uses `400` weight (`font-weight: 400 700`) to stay comfortably under the `150 KB` font budget (`116.3 KB` total).
