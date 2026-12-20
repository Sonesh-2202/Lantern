# Design Tooling & Third-Party Skill Audit

Project-local design skills installed under `.design-skills/` (gitignored so third-party reference
files stay local and out of git history) during Phase F0 of the Lantern front-end build. Every
`SKILL.md` and script was read and statically scanned before installation.

**Rules applied:**
- Project-local only (zero edits to `~/.claude`, `~/.agents`, `~/.cursor`, or any global config).
- Zero hooks installed (all `hooks:` frontmatter stripped).
- Zero network calls executed from any skill or script.
- At most **5 design skills active** in any phase.

## Installed & Audited Skills

| Skill | Source | Pinned Commit | Subset Installed | Audit Result | Active? | Role |
|---|---|---|---|---|---|---|
| `frontend-design` | https://github.com/anthropics/skills (`skills/frontend-design`) | `c82f95bc9d46711013adb11f692bcd915f559ce0` | `SKILL.md`, `LICENSE.txt` | **PASS** — pure markdown instructions, 0 script/network/config matches. | **Yes (1/5)** | Aesthetic direction, typography, anti-default planning |
| `design-taste-frontend` | https://github.com/Leonxlnx/taste-skill (`skills/taste-skill`) | `bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb` | `SKILL.md` (Stop hook stripped), `references/`, `LICENSE` | **PASS with exclusions** — stripped YAML `hooks:` Stop command (`gate.mjs`); excluded bundled JS runtime/effects/forms scripts (contained `fetch()` helpers). | **Yes (2/5)** | Art direction, composition, plain-language hierarchy |
| `impeccable` | https://github.com/pbakaus/impeccable (`skill/reference`) | `ba1ff6f68a9f5ac8b0ef3275214765a0ec41a83f` | `audit.md`, `polish.md`, `craft-floor.md`, `critique-rubric.md`, `LICENSE` | **PASS with exclusions** — reference markdown only; excluded Rust CLI, browser extension, plugin hooks, and editor configs. | **Yes (3/5)** | Technical `audit` scoring (20-pt) and `polish` pass |
| `avoid-ai-design` | https://github.com/funboy322/avoid-ai-design | `2cac8120da96b10101b38b4a3941ae3d781e6326` | `SKILL.md`, `references/`, `scripts/detect.mjs`, `LICENSE` | **PASS** — zero-dependency local Node scanner; 0 network calls, 0 global config writes. | **Yes (4/5)** | Anti-slop catalog + automated code-certain scanner |
| `unslop-ui` | https://github.com/felipebasurto/unslop-ui (`skills/unslop-ui`) | `b3338b7d4a4c193cd49ed13569fba6a7e5d91042` | `SKILL.md`, `references/`, `LICENSE` | **PASS** — pure markdown rules (explicitly forbids editing agent configs); excluded eval fixtures/Python runner. | **Yes (5/5)** | Copy & decorative chrome cleanup (U1–U25) |
| `web-design-guidelines` | https://github.com/vercel-labs/agent-skills (`skills/web-design-guidelines`) | `18e8440f8e9eebe072fe1617bf19af957e942a97` | `SKILL.md`, `references/command.md` | **PASS with note** — offline pinned snapshot (`SHA-256: d246b026...`); `SKILL.md` forbids network fetches. Line 39 mentions a manual `curl` updater which we **do not run**. | Review pass only | Code-level web interface & accessibility checklist |
| `ui-ux-pro-max` | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill (`src/ui-ux-pro-max`) | `c0bde09e2d215e6572682ee278f78f8676465a54` | `data/`, `scripts/core.py`, `scripts/search.py`, `LICENSE` | **PASS with exclusions** — offline BM25 CSV lookup only (zero HTTP/socket/subprocess calls); excluded global CLI & platform templates. | Lookup only | Palette, font pairing, and chart-style reference |
| `emil-design-eng` | https://github.com/emilkowalski/skills (`skills/emil-design-eng`) | `82d613b20ae1ef6e8c1951232d8f8edabf784f95` | `SKILL.md`, `LICENSE` | **PASS** — pure markdown instructions, 0 script/network/config matches. | Reference only | Motion timing, easing curves, press/focus feel |

## Rejected / Excluded Items

- **`taste-skill` `hooks.Stop` command and `scripts/`:** excluded to prevent registering a Stop hook or executing third-party JS containing `fetch()` calls.
- **`vercel-agent-skills/web-design-guidelines` manual `curl` updater (line 39):** never executed; pinned offline `references/command.md` is used exclusively.
- **`impeccable` Rust CLI, VS Code/Chrome extensions, and platform hook manifests:** excluded; only markdown audit/polish rubrics are installed.
- **`ui-ux-pro-max-cli` global installer:** excluded; only offline CSV data and local Python BM25 search scripts are copied.

## Installed Harness Tools Used

- **ECC `e2e-runner` + headless Chrome / Playwright:** E2E tests across 360 px, 768 px, and 1280 px, light and dark themes, `prefers-reduced-motion`, both drills, and axe-core accessibility audits.
- **EGM goldfish reviewers (`egm-comprehension`, `egm-structural`, `egm-codebase-details`):** cold reads of screenshots, copy, heading hierarchy, and `docs/FRONTEND-CONTRACT.md` alignment.

## Conflict Resolution Order

When rules from two sources disagree, the higher item wins:

1. **Accessibility & safety** (WCAG 2.2 AA, colour-blind-safe severity, privacy/consent guarantees, `DRILL`/`DEMO DATA` labels)
2. **`docs/DESIGN.md`** (the chosen Lantern visual system and tokens)
3. **`impeccable`** (technical audit & polish checks)
4. **`design-taste-frontend`** (art direction & hierarchy)
5. **All remaining skills** (`frontend-design`, `avoid-ai-design`, `unslop-ui`, `web-design-guidelines`, `emil-design-eng`, `ui-ux-pro-max`)
