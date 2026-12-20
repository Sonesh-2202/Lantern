# Tooling Inventory (ECC & EGM)

Verified on 2026-12-20 before running the verification pass.
Fresh-context subagents: **confirmed working** (`invoke_subagent` returned `FRESH_SUBAGENT_OK` with isolated conversation context and workspace read access).

Plugin versions installed under `C:\Users\sones\.gemini\config\plugins\`:
- `ecc` v2.2.3 (`C:\Users\sones\.gemini\config\plugins\ecc\`) — agents, skills, rules, and hooks.
- `egm` v0.2.0 (`C:\Users\sones\.gemini\config\plugins\egm\`) — Elephant-Goldfish Model agents, skills, and Windsurf-style workflows. No `hooks.json` or `commands/` directory is present.
- Note: neither `ecc` nor `egm` installs a `commands/` directory in this environment (`ecc` exposes skills/agents/rules/hooks; `egm` exposes skills/agents and `.windsurf/workflows/`).

## EGM Agents (`egm` v0.2.0)

| Real name | Role / Job |
|---|---|
| `egm-codebase-details` | Pedantic auditor checking docs against actual codebase implementation |
| `egm-comprehension` | Naive reader checking docs for undefined terms, acronyms, and gaps |
| `egm-design` | Hostile design critic (architecture, scalability, unmitigated risks) |
| `egm-implementation-readiness` | Tech lead checking plans for unambiguous actionable instructions |
| `egm-inventive-catalyst` | TRIZ-style contradiction finder for design trade-offs |
| `egm-structural` | Heading hierarchy, formatting, and template compliance validator |
| `egm-style` | Copy editor for clarity, precision, brevity, and objective framing |
| `egm-synthesizer` | Compiles and deduplicates parallel Goldfish reviewer reports |
| `egm-zoom-out` | High-altitude skeptic focused on simplicity, minimalism, YAGNI, reuse |
| `egm-bootstrap-orchestrator` | Orchestrates directory README bootstrapping across subtrees |

## EGM Skills (`egm/skills/*`)

| Real name | Job |
|---|---|
| `egm` | Router / entry point for EGM workflows |
| `egm-bootstrap` | Bootstrap directory README files |
| `egm-brainstorm` | Interactive ideation and RFC shaping |
| `egm-draft` | Section-by-section design doc drafting |
| `egm-drift-report` | Detect drift between design documents and live code |
| `egm-lite` | Lightweight 5-step EGM loop for small changes and fixes |
| `egm-resolve` | Ingest Goldfish deficiency reports and resolve findings |
| `egm-review` | Five-phase Goldfish document review protocol |
| `egm-review-loop` | Antagonistic multi-agent review loop |

Note: `.windsurf/workflows/` contains matching workflow files (`egm.md`, `egm-bootstrap.md`, `egm-brainstorm.md`, `egm-draft.md`, `egm-drift-report.md`, `egm-lite.md`, `egm-resolve.md`, `egm-review.md`, `egm-review-loop.md`).

## Key ECC Agents Mapped to Lantern Jobs

70 agent definitions are installed in `C:\Users\sones\.gemini\config\plugins\ecc\agents\`. Those relevant to Lantern's verification and front-end handoff:

| Real name | Job in Lantern |
|---|---|
| `security-reviewer` | Privacy/security audit (`disclosure.js`, `consent.js`, `/api/llm`, XSS, secrets) |
| `code-reviewer` | Code quality audit (geo, CAP, timezones, budget, errors) |
| `silent-failure-hunter` | Life-safety / missing-data / swallowed-error audit |
| `typescript-reviewer` | JS/TS + JSDoc checkJs type safety and async patterns |
| `pr-test-analyzer` | Test quality, coverage gaps, canary verification |
| `architect` | Design-level findings and trade-offs |
| `doc-updater` | Keeping docs synchronized with code |
| `refactor-cleaner` | Dead-code identification (deferred to `AFTER-JAN-11.md` unless P0/P1) |
| `tdd-guide` | Red-green-refactor workflow for P0/P1 fixes |
| `a11y-architect` | Front-end WCAG 2.2 accessibility audit |
| `react-reviewer` | Front-end React/JSX review (if React is used) |
| `vue-reviewer` | Front-end Vue review (if Vue is used) |
| `performance-optimizer` | Front-end bundle/render/Core Web Vitals optimization |
| `e2e-runner` | Front-end Playwright / browser E2E tests |
| `gan-evaluator` / `gan-generator` / `gan-planner` | Optional iterative UI evaluation loop |
| `bengali-reviewer` | Not directly applicable (Lantern languages: en, de, es, ta, hi) |

Other installed ECC agents (not used for Lantern JS/web): `agent-evaluator`, `build-error-resolver`, `chief-of-staff`, `code-architect`, `code-explorer`, `code-simplifier`, `comment-analyzer`, `commit-reviewer`, `conversation-analyzer`, `cpp-build-resolver`, `cpp-reviewer`, `csharp-reviewer`, `dart-build-resolver`, `database-reviewer`, `django-build-resolver`, `django-reviewer`, `docs-lookup`, `fastapi-reviewer`, `flutter-reviewer`, `fsharp-reviewer`, `gdscript-reviewer`, `go-build-resolver`, `go-reviewer`, `harmonyos-app-resolver`, `harness-optimizer`, `healthcare-reviewer`, `homelab-architect`, `java-build-resolver`, `java-reviewer`, `kotlin-build-resolver`, `kotlin-reviewer`, `loop-operator`, `marketing-agent`, `mle-reviewer`, `network-architect`, `network-config-reviewer`, `network-troubleshooter`, `opensource-forker`, `opensource-packager`, `opensource-sanitizer`, `php-reviewer`, `planner`, `python-reviewer`, `pytorch-build-resolver`, `rag-pipeline-reviewer`, `react-build-resolver`, `ruby-reviewer`, `rust-build-resolver`, `rust-reviewer`, `seo-specialist`, `spec-miner`, `swift-build-resolver`, `swift-reviewer`, `type-design-analyzer`.

## Key ECC Skills Mapped to Lantern Jobs

54 skills are installed in `C:\Users\sones\.gemini\config\plugins\ecc\skills\`. Relevant ones:

| Real name | Job |
|---|---|
| `verification-loop` | Structured build/type/test/security/diff verification |
| `tdd-workflow` | Failing-test-first fix discipline for confirmed P0/P1 findings |
| `production-audit` | Deploy readiness audit (Vercel, env, CORS, fallbacks) |
| `error-handling` | Error-handling and fallback review |
| `ai-regression-testing` | Guarding against blind spots and canary checks |
| `e2e-testing` | Playwright E2E patterns (front-end handoff) |
| `browser-qa` | Post-deploy UI verification, breakpoints, axe-core a11y |
| `click-path-audit` | Tracing interactive buttons/consent flows end-to-end |
| `ui-canvas` | Component mockup preview (front-end handoff) |
| `plan-canvas` | Visual plan annotation |
| `eval-harness` | Pass/fail evaluation criteria |
| `santa-method` | Dual independent adversarial review |
| `conventional-commit-review` | Commit message review before committing |
| `agent-self-evaluation` | 5-axis quality scorecard on final output |
| `growth-log` | Reusable lesson capture after debugging |

All other installed ECC skills: `agent-introspection-debugging`, `agent-sort`, `architecture-decision-records`, `brownfield-retrospective`, `ck`, `code-tour`, `codebase-onboarding`, `codehealth-mcp`, `config-gc`, `configure-ecc`, `context-budget`, `continuous-learning`, `continuous-learning-v2`, `council`, `council-multi-model`, `deepseek-harness-setup`, `delivery-gate`, `dev-team`, `ecc-guide`, `ecc-recipes`, `git-workflow`, `hookify-rules`, `inherit-legacy-style`, `intent-driven-development`, `iterative-retrieval`, `living-docs-governance`, `loop-design-check`, `plankton-code-quality`, `product-lens`, `repo-scan`, `rules-distill`, `skill-comply`, `skill-host-compat`, `skill-scout`, `skill-stocktake`, `story-lifecycle`, `strategic-compact`, `unified-memory`, `windows-desktop-e2e`.

## Active Hooks (`ecc/hooks.json` — `ecc-guard`)

| Event | Matcher | Hook | Timeout |
|---|---|---|---|
| `PreToolUse` | `run_command` | `pre:bash:dispatcher` | 15 s |
| `PreToolUse` | `write_to_file\|write_file\|create_file\|replace_file_content\|multi_replace_file_content\|edit_file` | `pre:edit-write:gateguard-fact-force`, `pre:config-protection` | 10 s, 5 s |
| `PreToolUse` | `write_to_file\|write_file\|create_file` | `pre:write:doc-file-warning` | 5 s |
| `PostToolUse` | `write_to_file\|write_file\|create_file\|replace_file_content\|multi_replace_file_content\|edit_file` | `post:edit:accumulator` | 10 s |
| `Stop` | (all) | `stop:format-typecheck`, `stop:check-console-log` | 300 s, 30 s |

All hooks run through `C:\Users\sones\.gemini\config\plugins\ecc\scripts\hooks\antigravity-hook-bridge.js`.

## Built-in / MCP Tools

- Built-in subagents: `self`, `research`, `browser`, `image-generator`
- MCP server: `ecc_ecc-memory` (`memory_doctor`, `memory_read`, `memory_save`, `memory_search`)
