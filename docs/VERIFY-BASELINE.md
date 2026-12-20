# Verification Baseline (and Final Comparison)

Date: 2026-12-20
Repo: `lantern` (HEAD `7d98cbc` + verification fixes in working tree), challenge repo: `agentic-web` (HEAD `588a6b1`, already up to date with `origin/main`; no new official validator beyond `conformance/check_site.mjs`).
Node: `v26.13.1`, npm: `11.20.0`, Chrome: `159.0.8154.108`.

## Baseline vs Final

| Check | Baseline (2026-12-20, `7d98cbc`) | After Fixes (2026-12-20) |
|---|---|---|
| `node tools/gate.mjs` exit | **0 (PASS)** — 36/36 steps, 43 s | **0 (PASS)** — 36/36 steps, 44 s |
| `tsc -p tsconfig.json` | PASS (1 s) | PASS (1 s) |
| Core tests (`packages/core/test/*.test.mjs`) | 142 pass, 0 fail, 0 skipped | **167 pass, 0 fail, 0 skipped** (+25 regression & oracle tests; `verify_fixes.test.mjs` re-run green after adding hardcoded unsafe-phrase list) |
| Desk & hub tests (`sites/*/test/*.test.mjs`) | 63 pass, 0 fail, 0 skipped | **69 pass, 0 fail, 0 skipped** (+6 proxy/SSE/concurrency/storage/feed tests) |
| Tools tests (`tools/test/*.test.mjs`) | 22 pass, 0 fail, 0 skipped | 22 pass, 0 fail, 0 skipped (tightened `gen-config.test.mjs` assertions) |
| `validate-registry`, `validate-shelters`, `validate-care` | PASS | PASS |
| `check-desk-privacy.mjs` | PASS | PASS |
| `vendor.mjs --check` | PASS | PASS |
| `gen-config.mjs --env local --check` | PASS | PASS |
| `validateRegions` (`config/regions.json`) | PASS | PASS |
| `tests/runtime/hazard_facts_check.mjs` (Chrome) | PASS (3 s) | PASS (3 s) |
| `tests/browser/validator_and_poster_check.mjs` (Chrome) | PASS (1 s) | PASS (1 s) |
| `tests/leak/leak_test.mjs` (Node) | PASS (18/18, 0 canary hits) | PASS (18/18, 0 canary hits) |
| `tests/leak/chrome_leak_test.mjs` (Chrome) | PASS (29/29, 0 canary hits, 0 key/cookie leaks) | PASS (29/29, 0 canary hits, 0 key/cookie leaks) |
| `tests/hub/drill_start_check.mjs` (flood & cyclone) | PASS (1 s, 2 s) | PASS (1 s, 2 s) |
| `build_network --check` (all 5 sites) | PASS | PASS |
| `check_partner` (all 5 sites + hub -> 3 desks) | PASS | PASS |
| `conformance/check_site.mjs --local-site --scripted-only` | PASS on all 5 sites (`hub`, `hazard-desk`, `shelter-desk`, `care-desk`, `desk-template`). Warnings: `S2` (5, expected on local http), `M4` (hub, expected local `base_url`). Real model skipped. | PASS on all 5 sites (same expected local warnings). Real model skipped. |
| `tools/check-secrets.mjs` (tree & history) | PASS (0 findings, 14 commits) | PASS (0 findings, 14 commits) |
| `tests/hub/otari_smoke.mjs --dry-run` | PASS (0 canary values in model context, no call made) | PASS (0 canary values in model context, no call made) |
| `tools/post-deploy-check.mjs` (production URLs) | Not run — `production.json` origins empty | Not run — `production.json` origins empty |

## Canary Checks (Pre-Fix vs Post-Fix)

| Canary mutation | Pre-fix | Post-fix |
|---|---|---|
| Widen `POLICY.hazard_check.shares` + `refrigerated_medication` | `privacy.test`: PASS (**P0 GAP**), `leak_test`: PASS (**P0 GAP**) | `privacy.test`: **FAIL (CAUGHT)**; `leak_test`: PASS (runtime byte test; policy pinned by `privacy.test`) |
| Set `POLICY.shelter_match.preciseGrantable = true` | `privacy.test`: PASS (**P0 GAP**) | `privacy.test`: **FAIL (CAUGHT)** |
| Remove `"no need to evacuate"` from `BANNED_PHRASES` | `i18n/plan/hub`: PASS (**P0 GAP**) | `verify_fixes.test`: **FAIL (CAUGHT)** |

## Notes

- Official challenge conformance script (`conformance/check_site.mjs`) is unchanged on `agentic-web` `origin/main` (`588a6b1`).
- New remote branch observed in `agentic-web`: `origin/worktree-otari-eu-signin` (not merged into `main`).
- `docs/PRIVACY-MODEL.md` was missing at baseline and created during this pass.
