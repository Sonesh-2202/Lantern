# Front-End Tooling Handoff

Installed ECC and EGM agents, skills, and tools relevant to building and verifying the Lantern landing page and front end (`docs/FRONTEND-CONTRACT.md`).

> **Scope note:** No front-end UI was built during the verification pass. Feature freeze applies until after 11 Jan 2027 except for approved front-end work against `docs/FRONTEND-CONTRACT.md`.

## Recommended Agents (`C:\Users\sones\.gemini\config\plugins\ecc\agents\`)

| Real name | Front-end job | How to use |
|---|---|---|
| `a11y-architect` | WCAG 2.2 AA/AAA audit | Run after building consent cards, drill links, status banner, and printable pack view. Check contrast, keyboard navigation, focus traps, ARIA live regions for `#hub-status` and `#plan-error`, and screen-reader labels for `DRILL` / `DEMO DATA` banners. |
| `react-reviewer` | React/JSX component review | Use only if the landing page / UI is built with React; audits hook deps, render perf, XSS safety, and accessible JSX. |
| `vue-reviewer` | Vue Composition API review | Use only if built with Vue. |
| `performance-optimizer` | Core Web Vitals & bundle size | Check LCP, CLS, INP, minimal JS payload, and offline/slow-network loading for crisis conditions. |
| `e2e-runner` | Playwright E2E flows | Automate the landing-page flows: hub reachable vs unreachable, `demo_proxy` status states (`live`, `disabled`, `expired`, `budget_refused`, `unavailable`, `unreachable`), one-click flood/cyclone drill links, consent card Allow/Decline, and printable pack download in Chrome. |
| `security-reviewer` | XSS, CSP, link/URI safety | Review any HTML templating, query-param parsing (`?drill=`, `?start=`), and external links. |
| `code-reviewer` | General UI code quality | Run after every front-end PR/commit. |

## Recommended Skills (`C:\Users\sones\.gemini\config\plugins\ecc\skills\`)

| Real name | Front-end job | How to use |
|---|---|---|
| `ui-canvas` | Visual component preview | Preview consent card, mode badge, 60-second tour, and drill CTA mockups locally before committing to framework code. |
| `browser-qa` | Post-deploy UI verification | Smoke-check console errors, Core Web Vitals, 3 responsive breakpoints (mobile/tablet/desktop), and axe-core accessibility audits with a SHIP / DO-NOT-SHIP verdict. |
| `e2e-testing` | Playwright patterns & POM | Structure resilient E2E specs for `tests/` (no flaky sleeps, trace/screenshot artifacts). |
| `click-path-audit` | Interactive state tracing | Trace every control (`Make the plan without the model`, `Start the drill`, `No drill` option, `Allow once`, `Decline`, `Save the plan as a file`) through shared state to prevent conflicting updates. |
| `verification-loop` | Quality gate | Run typecheck, lint, unit, E2E, security, and diff checks before shipping. |
| `tdd-workflow` | Test-first UI fixes | Write failing component/Playwright checks before fixing UI bugs. |

## EGM Review Personas (`C:\Users\sones\.gemini\config\plugins\egm\agents\`)

| Real name | Front-end job | How to use |
|---|---|---|
| `egm-comprehension` | Naive-reader copy audit | Audit landing-page text, 60-second tour (`tour.json`), and consent card wording for jargon or unclear safety disclaimers. |
| `egm-codebase-details` | Contract drift check | Verify the built front end matches `docs/FRONTEND-CONTRACT.md` (states, drill links, `tour.json` bounds, desk labels). |
| `egm-structural` | Visual/document hierarchy | Verify heading hierarchy, landmarks, and printable A4 pack layout. |

## Key Contract Reminders (`docs/FRONTEND-CONTRACT.md`)

- **Do not** auto-answer or pre-check consent cards.
- **Do not** pass keys, routers, models, or household fields in URL query parameters.
- **Do** show `DEMO DATA`, `DRILL`, unverified-source, and ODbL attribution clearly in every state and language.
- **Do** handle `unreachable` alongside `live`, `disabled`, `expired`, `budget_refused`, and `unavailable` from `GET /api/llm/status`.
- **Do** test actual printable plan download (`lantern-plan.json` and `lantern-plan.html`) in Chrome (`SUB-16`).
- **Do** preserve `frame-ancestors 'none'` / `X-Frame-Options: DENY` on top-level pages while leaving `/bridge/*` frameable.
