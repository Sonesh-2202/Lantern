# Go-Live Checklist (Vercel, 4 Projects)

Exact deployment order for Lantern's four Vercel projects. Complements [`docs/DEPLOY.md`](DEPLOY.md). No secrets belong in git; set sensitive variables only in Vercel.

## Pre-flight on your machine

1. Confirm clean tests, config, typecheck, and secret scan:
   ```powershell
   npm run typecheck
   npm test
   npm run config:check
   npm run secrets
   ```
2. Push your intended release branch (`main`) to GitHub so Vercel can import it.
3. Have ready:
   - GitHub repository URL connected to Vercel.
   - Otari API key (optional; without it the hub runs in deterministic rules-only mode).
   - Upstash Redis REST URL and REST token (optional; without them the shelter desk uses flagged `memory-fallback`).
   - Node.js 22+ and Google Chrome locally for post-deploy verification.

## Step 1 — Create all four Vercel projects first (before final deploy)

Create all four projects in Vercel (**Add New... > Project > Import**) first, one per folder, **before** filling `production.json` and running the final production deploy:

| Order | Project name | Root Directory | Serves |
|---|---|---|---|
| 1 | `lantern-hazard-desk` | `sites/hazard-desk` | Hazard desk page, `/api/alerts` |
| 2 | `lantern-shelter-desk` | `sites/shelter-desk` | Shelter desk page, `/api/shelters`, `/api/shelter-actions` |
| 3 | `lantern-care-desk` | `sites/care-desk` | Care desk page, `/api/care` |
| 4 | `lantern-hub` | `sites/hub` | Hub UI (`app/hub.js`), `/api/llm/*` demo proxy |

For **each** project:
1. Set **Root Directory** to the exact path above (do not change it after the first deploy).
2. Under **Build and Deployment > Root Directory**, enable **Include source files outside of the Root Directory in the Build Step** (the build runs `node ../../tools/gen-config.mjs` and reads `config/`).
3. Leave **Framework Preset** as **Other**. Leave **Build Command** and **Output Directory** blank (`vercel.json` supplies both).
4. Set **Settings > General > Node.js Version** to **22.x**.
5. Turn **Settings > Deployment Protection** **Off** for Production (otherwise conformance checks and cross-site browser fetches return `401` or redirect to Vercel login).

> **Expected first import state:** Do not expect a green deploy until Step 3 fills `config/environments/production.json`. Copy each project's assigned `https://*.vercel.app` production domain from its Overview page.

Command to run after Step 1 (verify you recorded all four unique `https://` domains with no trailing slash):
```powershell
# Record locally only; do not commit temporary files
echo "hazard=<domain> shelter=<domain> care=<domain> hub=<domain>"
```

## Step 2 — Set Environment Variables per project

In **Settings > Environment Variables**, add for **Production** (and **Preview** if previews are enabled):

| Project | Variable | Value / guidance | Sensitive? |
|---|---|---|---|
| **All 4 projects** | `LANTERN_ENV` | `production` (**required**; build fails if unset) | No |
| `lantern-hub` | `UPSTASH_REDIS_REST_URL` | Upstash REST URL (**required** for live demo model; proxy fails closed with `503` deterministic mode in production if missing) | **Yes** |
| `lantern-hub` | `UPSTASH_REDIS_REST_TOKEN` | Upstash REST token (**required** for live demo model; proxy fails closed with `503` deterministic mode in production if missing) | **Yes** |
| `lantern-hub` | `OTARI_API_KEY` | Your Otari API key (without it, hub runs in deterministic mode) | **Yes** |
| `lantern-hub` | `OTARI_BASE_URL` | `https://api.otari.ai/api/v1` | No |
| `lantern-hub` | `OTARI_MODEL` | `alibaba/qwen3.8-flash` | No |
| `lantern-hub` | `OTARI_CREDITS_EXPIRE` | `2027-01-10T23:59:59Z` (ISO UTC date; fail-closed if malformed) | No |
| `lantern-hub` | `LLM_PROXY_MAX_CALLS` | `200` (per function instance, in-memory) | No |
| `lantern-hub` | `LLM_PROXY_DISABLED` | `0` (set to `1` to force deterministic mode immediately) | No |
| `lantern-shelter-desk` | `UPSTASH_REDIS_REST_URL` | Upstash REST URL (without it, falls back to flagged `memory-fallback`) | **Yes** |
| `lantern-shelter-desk` | `UPSTASH_REDIS_REST_TOKEN` | Upstash REST token | **Yes** |

> **Required spend guardrail — Otari spend cap:** Before deploying `lantern-hub` with `OTARI_API_KEY`, **set a hard spend / credit cap in your Otari dashboard**. `LLM_PROXY_MAX_CALLS` is currently an in-memory per-instance counter (and missing Upstash variables on `lantern-hub` fail closed with `503` deterministic mode); the Otari account cap is the real global limit on spend.

> **Pre-deploy note on CORS / proxy origins:** `tools/gen-config.mjs` generates `allowed_peers`, `llm_router.base_url`, `hub-config.json`, `lantern_hub.hocon`, `lantern_hub.network.json`, `config/registry.json`, and all four `vercel.json` CORS headers from `production.json`. However, the serverless API handlers (`sites/hub/api/llm.js` for `GET /api/llm/status`, `sites/hazard-desk/api/alerts.js`, `sites/shelter-desk/api/shelters.js`, `sites/care-desk/api/care.js`) still emit `Access-Control-Allow-Origin: *` in code, and `POST /api/llm/chat/completions` checks `Origin` against the request's `Host` header rather than a generated allowlist.

Command to run after Step 2 (verify no secrets leaked into the repo):
```powershell
npm run secrets
```

## Step 3 — Fill `config/environments/production.json`

Edit only `config/environments/production.json`. Leave `environment`, `network`, and `label` as-is unless renaming a deployment. Fill these fields with the exact `https://` origin (no path, no query string, no trailing slash, and all four origins unique):

| JSON field | Required format | Example |
|---|---|---|
| `hub.origin` | `https://<domain>` | `https://lantern-hub.vercel.app` |
| `desks.hazard.origin` | `https://<domain>` | `https://lantern-hazard-desk.vercel.app` |
| `desks.shelter.origin` | `https://<domain>` | `https://lantern-shelter-desk.vercel.app` |
| `desks.care.origin` | `https://<domain>` | `https://lantern-care-desk.vercel.app` |
| `cors.publicRead` | `"*"` (recommended for public manifests) or hub origin | `"*"` |

Commands to run after Step 3 (writes nothing; exits `1` on any empty, non-`https`, local, duplicate, or trailing-slash origin):
```powershell
node tools/gen-config.mjs --env production --validate
npm test -- tools/test/gen-config.test.mjs
```

> **Do not** commit generated local files overwritten for production. Committed files stay at `local` values; each Vercel build runs `node ../../tools/gen-config.mjs --env production` inside its own build container.

## Step 4 — Commit, push, and deploy

```powershell
git add config/environments/production.json
git commit -m "config: set production origins for the four Vercel projects"
git push origin main
```

Wait until all four Vercel deployments show **Ready** (green).

## Step 5 — Verify live deployments

Run each command in order from the repo root:

1. Check that **Deployment Protection is NOT blocking production URLs** (every URL must return HTTP `200` JSON, never `401` or a login redirect):
   ```powershell
   $cfg = Get-Content config/environments/production.json | ConvertFrom-Json
   foreach ($u in @($cfg.hub.origin, $cfg.desks.hazard.origin, $cfg.desks.shelter.origin, $cfg.desks.care.origin)) {
     $r = Invoke-WebRequest -Uri "$u/agent-manifest.json" -MaximumRedirection 0 -UseBasicParsing -ErrorAction Stop
     Write-Host "$($r.StatusCode) $u/agent-manifest.json"
   }
   ```
   (If any URL returns `401` or `302`/`307`, disable **Settings > Deployment Protection** on that Vercel project and re-check.)

2. HTTP + official conformance checks (`check_site` and `check_partner`):
   ```powershell
   node tools/post-deploy-check.mjs
   ```
   (Add `--skip-official` to run HTTP checks only.)

3. Cold-start headless Chrome check (no key, no cookies, flood drill, cyclone drill, simulated proxy `503` deterministic fallback):
   ```powershell
   node tools/cold-start-check.mjs --env production
   ```

4. Optional real-model smoke test (only if `OTARI_API_KEY` is set in `.env`; makes **1** real Otari call):
   ```powershell
   npm run otari:smoke
   ```

5. Record live output, date, and the four production URLs in [`docs/SUBMISSION.md`](SUBMISSION.md).

## Rollback

Use the fastest rollback matching the failure:

1. **Bad model / runaway Otari spend / proxy errors (no redeploy needed):**
   - In Vercel → `lantern-hub` → **Settings > Environment Variables**, set `LLM_PROXY_DISABLED=1` and trigger **Redeploy** (or disable the key in the Otari dashboard). The hub continues serving full deterministic plans.
2. **Bad code or frontend regression on one project:**
   - In Vercel → affected project → **Deployments** → open the last known-good Ready deployment → click **... > Promote to Production** (instant rollback).
   - If you changed `config/environments/production.json` to an invalid URL, revert that commit and push:
     ```powershell
     git revert <commit-sha>
     git push origin main
     ```
3. **Shelter Redis issue:**
   - Remove or fix `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` on `lantern-shelter-desk` and redeploy. Without them, reads/writes fall back to flagged `memory-fallback` instead of crashing.
4. **Re-verify after any rollback:**
   ```powershell
   node tools/post-deploy-check.mjs --skip-official
   node tools/cold-start-check.mjs --env production
   ```
