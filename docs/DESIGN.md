# Lantern Design Direction & System Specification

**Status:** **LOCKED — Direction A (Harbour Signal), React + Vite + Lenis + GSAP.**  
**Scope:** Landing page, Hub flow, Ledger panel, and consistent identity for `hazard-desk`, `shelter-desk`, and `care-desk`.  
**Stack decision (Owner):** React 19 + Vite + **Lenis** smooth scroll + **GSAP** motion (all bundled locally, zero CDN, zero new external hosts). Landing JS budget raised from 60 KB to **≤ 140 KB gzipped** (excluding vendored `runtime/`, which stays read-only and lazy-loaded). Fonts remain strictly **≤ 150 KB total**. Lenis and GSAP transforms auto-disable under `prefers-reduced-motion: reduce`.  
**Conflict rule:** Accessibility & safety → this document → `impeccable` → `design-taste-frontend` → remaining skills (`docs/DESIGN-TOOLING.md`).

---

## 1. Personality & Hard Constraints

- **Personality:** Calm, precise, humane. Think transit wayfinding, an airline safety card, and a good weather chart — not a startup landing page.
- **Banned patterns:** Purple or blue-purple gradients; Inter, Roboto, Geist, or Poppins as default face; cream + terracotta; near-black + acid green; slate-blue dark defaults; glassmorphism; emoji as icons; pill above the hero; 3-card icon grids; stock imagery; "revolutionize"/AI hype copy; fade-up on everything; grey body text; coloured card side-stripes (`border-l-4`).
- **Network rule:** Zero new external hosts — no CDN, no Google Fonts, no analytics, no map tiles. Self-host subsetted open-licence (OFL) `.woff2` fonts under **150 KB total**.
- **Accessibility floor:** WCAG 2.2 AA minimum (primary ink ≥ 14:1, secondary ink ≥ 8:1), 360 px wide first, interactive targets ≥ 44 × 44 px, survives 200% text size without overflow or clipping, honours `prefers-reduced-motion`, full keyboard focus (`:focus-visible`).

---

## 2. Three Proposed Directions (choose one at GATE)

All three pass `avoid-ai-design/scripts/detect.mjs` with **0 P0 findings** (the lone P1 is `T7` because offline style tiles wait for Phase F2's self-hosted `.woff2` subsets).

### Direction A — **Harbour Signal** *(Recommended)*
- **Mental model:** Ferry-terminal departure board paired with a pilot chart.
- **Palette (light / dark):**
  - Ground `#F6F8F7` / `#141918` · Surface `#FFFFFF` / `#1D2422` · Ink `#121E1B` / `#EAF0EE` (16.4:1 / 14.7:1)
  - Secondary Ink `#384A45` / `#AFC0BA` (8.8:1 / 8.5:1)
  - Primary Action (petrol-teal) `#0E5A6D` / `#5BB3C6` · Chart Steel `#2E4352` / `#9AB3C4`
- **Type pair (OFL, self-hosted in F2):** **Atkinson Hyperlegible Next** (Latin, `tabular-nums`) + **Noto Sans Devanagari** + **Noto Sans Tamil**.
- **Component character:** Crisp wayfinding radii (`4px` controls, `6px` cards, `3px` chips), zero drop shadows, 1.5 px full borders on consent cards, paired local SVG schematic diagram.
- **Why it fits:** Atkinson Hyperlegible Next was designed specifically for low-vision and high-stress legibility (clear `0`/`O`, `1`/`l`/`I` in geohashes, times, and `112`). Fits the 150 KB font budget easily because only one Latin family is shipped alongside Devanagari and Tamil subsets. Night-mode charcoal-moss (`#141918`) avoids OLED harshness in a power cut.
- **Style tile:** [direction-a-harbour-signal.html](style-tiles/direction-a-harbour-signal.html) · [light PNG](style-tiles/direction-a-light.png) · [dark PNG](style-tiles/direction-a-dark.png)

### Direction B — **Safety Card**
- **Mental model:** Airline seat-pocket safety manual and station emergency placard.
- **Palette (light / dark):**
  - Cardstock `#FAFAFA` / `#161618` · Inset `#EFF2F6` / `#292B2F` · Ink `#15181C` / `#F1F2F4` (17.7:1 / 15.4:1)
  - Secondary Ink `#3B4350` / `#B8BDC7` (9.6:1 / 8.8:1)
  - Primary Action (international blue) `#174B87` / `#7FB1EC` · Safety Ochre `#8F5400` / `#E2A944`
- **Type pair (OFL, self-hosted in F2):** **IBM Plex Sans** (Latin) + **IBM Plex Sans Devanagari** + **Noto Sans Tamil**.
- **Component character:** Sharp `2px` radii, heavy `2px` full card frames, `4px` masthead top bar, solid numbered circles strictly for real ordered steps.
- **Why it fits:** Unmistakably reads as an emergency manual and prints cleanly on black-and-white A4 printers for offline packs and school/housing-society posters.
- **Style tile:** [direction-b-safety-card.html](style-tiles/direction-b-safety-card.html) · [light PNG](style-tiles/direction-b-light.png) · [dark PNG](style-tiles/direction-b-dark.png)

### Direction C — **Isobar Atlas**
- **Mental model:** Coastal tide almanac and national weather-service synoptic chart.
- **Palette (light / dark):**
  - Mineral Ash `#F2F4F3` / `#151815` · Chart Band `#E6ECE8` / `#252B26` · Ink `#1A221E` / `#EBF0EC` (15.6:1 / 15.1:1)
  - Secondary Ink `#3D4D45` / `#B2BEB5` (8.2:1 / 8.8:1)
  - Primary Action (deep pine) `#235347` / `#7CC4AA` · Almanac Brass `#7A4E1A` / `#DFAD69`
- **Type pair (OFL, self-hosted in F2):** **Source Serif 4** (headings) + **Noto Sans** (body) + **Noto Sans Devanagari** + **Noto Sans Tamil**.
- **Component character:** `3px` radii, hairline almanac tables, soft serif headings paired with crisp tabular numbers.
- **Why it fits:** Calmest, warmest editorial feel under stress. **Trade-off:** shipping an extra serif display face tightens the 150 KB total font budget across three scripts.
- **Style tile:** [direction-c-isobar-atlas.html](style-tiles/direction-c-isobar-atlas.html) · [light PNG](style-tiles/direction-c-light.png) · [dark PNG](style-tiles/direction-c-dark.png)

### Recommendation
Choose **Direction A (Harbour Signal)** — strongest crisis readability, most distinctive from generic blue manuals or editorial serifs, cleanest 150 KB multi-script font budget, and calmest night/low-battery palette.

---

## 3. Shared Severity & Mandatory Label System

Colour **never** carries meaning alone. Every status uses **three channels**: text + distinct SVG shape + colour-blind-safe hue (Okabe-Ito inspired). Alarm red is reserved **exclusively** for Extreme / life-threat.

| Label / Severity | Shape | Light (fg / bg / border) | Dark (fg / bg / border) | Rule |
|---|---|---|---|---|
| **Extreme** (life-threat) | Filled octagon | `#8C1D18` / `#FCEBE9` / `#8C1D18` | `#F29B96` / `#311A19` / `#F29B96` | Immediate threat to life only |
| **Severe** (act now) | Filled triangle | `#9A4300` / `#FDF1E4` / `#9A4300` | `#F2B066` / `#2F2113` / `#F2B066` | Urgent evacuation / action |
| **Moderate** (caution) | Filled diamond | `#6F5300` / `#FBF4D8` / `#6F5300` | `#E6C85A` / `#2B2612` / `#E6C85A` | Watch / prepare |
| **Minor** (info) | Filled circle | `#1B568C` / `#E7F0F9` / `#1B568C` | `#7FB8EA` / `#162432` / `#7FB8EA` | Advisory / non-urgent |
| **DRILL** | Diagonal-hatch square | `#5C4000` / `#FFF3C4` / `2px solid #8C6600` | `#F5D678` / `#2E2610` / `2px solid #D4AD3C` | Literal English `DRILL` in every language |
| **DEMO DATA** | Dashed circle | `#2B3A42` / `#E8EEF2` / `1px dashed #4C6270` | `#C9D8E2` / `#212A30` / `1px dashed #7F98A8` | Never hidden when demo records appear |
| **Unverified source** | Question-diamond | `#5C4000` / `#FFFFFF` / `1px solid #8C6600` | `#F5D678` / `#1D2422` / `1px solid #D4AD3C` | Shown whenever `verified === false` |
| **Stale** | Clock outline | `#6F4100` / `#FFF6E6` / `1px solid #9A5B00` | `#F2C07A` / `#2B2112` / `1px solid #C98A32` | Shown with exact age (`updated 2 days ago`) |
| **Unreviewed translation** | Language glyph | `#2E4352` / `#ECF1F4` / `1px solid #4E6A7E` | `#C2D4E0` / `#1D262D` / `1px solid #7C99AD` | Mandatory for `de`, `es`, `ta`, `hi` |
| **Original authority text** | Quote bar + source tag | `#121E1B` / `#F2F5F4` / `1px solid #5F756E` | `#EAF0EE` / `#1F2624` / `1px solid #6B827B` | Tagged with authority name + language code |

---

## 4. Tokens, Type Scale, Spacing & Motion (locked after GATE)

### Type Scale (`rem`-based so 200% zoom scales cleanly)
- `display`: `clamp(1.65rem, 4.5vw, 2.35rem)`, line-height `1.15`, weight `700`, max-measure `18ch`
- `h2`: `clamp(1.25rem, 2.5vw, 1.55rem)`, line-height `1.25`, weight `700`
- `h3`: `1.0625rem` (`17px`), line-height `1.3`, weight `700`
- `body`: `1rem` (`16px`), line-height `1.55`, max-measure `68ch` (Indic scripts `line-height: 1.65`)
- `small`: `0.875rem` (`14px`), line-height `1.45` (minimum readable size for labels/meta)
- `tabular`: `font-variant-numeric: tabular-nums` on clock times, km, budgets, and counts.

### Spacing & Layout
- 4 px base grid: `--space-1: 0.25rem`, `--space-2: 0.5rem`, `--space-3: 0.75rem`, `--space-4: 1rem`, `--space-5: 1.5rem`, `--space-6: 2rem`, `--space-7: 3rem`, `--space-8: 4rem`.
- Mobile-first at **360 px** single column, `16px` horizontal gutter.
- CSS **container queries** (`container-type: inline-size`) for consent cards, desk cards, and schematic diagram so they reflow inside panels without media-query fragility.
- All buttons, links, inputs, and theme/language controls: `min-height: 44px; min-width: 44px`.

### Motion Rules (`emil-design-eng`)
- **No fade-up-on-everything.** Zero decorative scroll-triggered entrances.
- UI transitions stay **≤ 200 ms** on **compositor-only** properties (`transform`, `opacity`):
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`
  - Press feedback: `transform: scale(0.97)` on `:active` (`120ms`).
  - Consent card / live activity item enter: `opacity 0 → 1` + `translateY(6px → 0)` (`180ms`, `var(--ease-out)`), interruptible CSS transition.
  - Drill receipt replay: purposeful sequential reveal showing real receipt timestamps, with a **Pause / Skip** control.
- Hover effects gated behind `@media (hover: hover) and (pointer: fine)`.
- `@media (prefers-reduced-motion: reduce)`: disable `transform` motion; retain crisp instant state & subtle opacity transitions so state changes remain legible.

### Dark Mode Design
- Engineered specifically for **night / low-battery crisis use**: low-luminance warm-neutral charcoal (`#141918` / `#161618` / `#151815`), softened high-contrast ink (never pure `#FFFFFF`), desaturated semantic fills, and zero bright neon glows.
- Follows `prefers-color-scheme: dark` by default with an explicit user Light/Dark toggle saved in `localStorage`.

---

## 5. Component Inventory

1. **Top Masthead & Controls** — wordmark, concise nav (Landing / Hub / Ledger / Desks), language switcher (`en`, `de`, `es`, `ta`, `hi`), Light/Dark toggle, truth-telling **Mode Badge** (`describeMode()`).
2. **Primary Drill CTA** — `"Run a 30-second drill"` (one-tap link to `?drill=flood&start=1` + secondary cyclone link).
3. **Receipt Replay Timeline** — replays an actual recorded drill from real receipt JSON (zero fake animation).
4. **Consent Card** — Lantern's own card (never the runtime's truncated 140-char card): full quoted sentence, `"The desk receives"`, `"Kept on this device"`, `Allow once` / `Decline`, resolved state badge.
5. **Live Desk Activity Feed** — real event stream of each desk call (`queued`, `awaiting consent`, `sent`, `received`, `declined`, `failed`, `budget deferred`).
6. **Plan View** — leave-by time with assumptions & unknowns, shelter + alternatives, care & power, go-bag checklist, sources with timestamps & verification tags, mid-crisis re-check input, local **SVG schematic** (position & straight-line distance computed on device, zero map tiles).
7. **Ledger ("What left your device")** — chronological table of every outbound request, destination origin, exact sentence, disclosed vs withheld fields, consent decision, and byte count.
8. **Budget & Error States** — live per-turn budget meter (`desk calls used / 4`, `reserved re-check`, `elapsed / 90 s`), unreachable hub/desk notices, declined-desk notice (never shown as "no danger").
9. **Resilience Desk Poster Preview** — printable sample for schools, housing societies, and factories with `mailto:` contact and QR preview.
10. **Desk Page Shell** — consistent header, publisher, data sources, verification status, `DEMO DATA` / `DRILL` badges, and ODbL attribution for `hazard-desk`, `shelter-desk`, and `care-desk`.

---

## 6. Copy Voice & UI Chrome Budget

- **Voice:** Plain, specific, short sentences. Active verbs (`"Allow once"`, `"Save plan file"`, `"Check alerts again"`). Zero filler, zero AI clichés, zero em dashes, zero exclamation marks in errors. Errors state what happened and what to do next.
- **Safety framing:** Always state clearly: *"Official alerts are the source of truth. Lantern supports them and never replaces them."*
- **Chrome budget:** ≤ **120** UI chrome string keys across `en`, `de`, `es`, `ta`, `hi`, loaded from structured i18n catalogs. Non-English catalogs (`de`, `es`, `ta`, `hi`) carry `reviewStatus: "unreviewed"` and display the unmistakable **Unreviewed translation** notice.
