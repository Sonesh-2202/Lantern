# Deploy

Status: Phase 0 contains only the checked platform limits. The per-site deployment steps
are written in Phase 7.

## Vercel limits (checked 2026-12-18)

All values come from Vercel's own docs on that date. Re-check them before relying on
them, since the pages change often.

### Plan restriction

- **Hobby is for personal or non-commercial use only** (Vercel Terms of Service,
  section 4, "Hobby Plan", updated 2026-10-19). The hackathon demo fits Hobby.
  Selling the Resilience Desk template, or running desks for paying organisations,
  needs Pro or another host.
  Source: https://vercel.com/legal/terms
- Hobby teams **cannot connect a project to a Git repository owned by a Git
  organisation**. Keep the repo under a personal account, or use a Pro team.
  Source: https://vercel.com/docs/limits

### Cron jobs

| | Jobs per project | Minimum interval | Precision |
|---|---|---|---|
| Hobby | 100 | **once per day** (more frequent expressions fail at deploy) | ±59 min |
| Pro | 100 | once per minute | per minute |

Cron Jobs are now called a legacy feature, to be migrated to "Schedules".
Consequence for Lantern: on Hobby, the CAP normaliser cannot poll feeds every few
minutes. It fetches on demand and relies on CDN caching (below). A daily cron is fine for
refreshing the WMO register snapshot.
Source: https://vercel.com/docs/cron-jobs/usage-and-pricing (updated 2026-11-05)

### Functions (Fluid compute, default for new projects)

| | Hobby | Pro |
|---|---|---|
| Max duration | 300 s default and max | 300 s default, 800 s max (1800 s beta) |
| Memory / CPU | 2 GB / 1 vCPU | up to 4 GB / 2 vCPU |
| Request body | 4.5 MB | 4.5 MB (20 MiB beta) |
| Response body | 4.5 MB, except streamed responses | same |
| File descriptors | 1,024 shared across concurrent executions | same |
| Default region | `iad1` (single region) | multiple regions possible |
| Runtime logs kept | 1 hour | 1 day |

Node.js versions available: 26.x (default), 24.x, 22.x. Pin with `engines.node` in
`package.json`.
Sources: https://vercel.com/docs/functions/limitations (updated 2026-12-11),
https://vercel.com/docs/functions/runtimes/node-js/node-js-versions,
https://vercel.com/docs/limits

### Hobby monthly allotments

| Resource | Hobby included |
|---|---|
| Function invocations | 1,000,000 |
| Active CPU | 4 CPU-hours |
| Provisioned memory | 360 GB-hours |
| Fast Data Transfer | 100 GB |
| Fast Origin Transfer | 10 GB |
| CDN requests | 1,000,000 |
| Global Config (formerly Edge Config) reads / writes | 50,000 / 250 |

A Hobby team that exceeds an allotment can be **paused**, usually for 30 days, and does
not resume on its own. For a life-safety demo this means: cache aggressively and cap the
LLM proxy so no single resource runs out before judging.
Sources: https://vercel.com/docs/plans/hobby (updated 2026-11-12),
https://vercel.com/docs/limits/fair-use-guidelines

Other general limits: 200 projects (Hobby), 100 deployments per day, 25 Vercel projects
per Git repository (Hobby), 2,048 routes per deployment (each `vercel.json` header,
rewrite or redirect counts), 100 MB CLI upload (Hobby), 15,000 files per CLI deployment.

### CDN caching

- Function responses are cached when they send `Cache-Control` with `s-maxage=N`,
  optionally `stale-while-revalidate=Z` and `stale-if-error=Z`. Available on all plans.
- Cacheable only for `GET`/`HEAD` without an `Authorization` header, status 200/404/410/
  301/302/307/308, under 10 MB, without `Set-Cookie`, without `private`/`no-store`, and
  without `Vary: Cookie` or `Vary: *`.
- Without a separate `CDN-Cache-Control`, Vercel strips `s-maxage` and
  `stale-while-revalidate` before the response reaches the browser.
- The query string is part of the cache key. Consequence: `/api/alerts` should receive a
  **coarsened** location (a geohash cell, not raw lat/lon), which both improves the hit
  rate and keeps precise location away from the desk.
- Cache entries are per region and best-effort.
Source: https://vercel.com/docs/caching/cdn-cache (updated 2026-12-16)

### Storage options

| Option | Status on Vercel | Free allowance |
|---|---|---|
| Vercel KV | **Discontinued.** Existing stores were moved to Upstash in Dec 2024. | n/a |
| Redis via Marketplace (for example Upstash) | Install the integration; Vercel injects credentials as env vars. | Upstash free tier: 250 MB, **500K commands per month**, 10 GB bandwidth, 1 database. Adding a payment method moves all free Upstash resources to paid plans. |
| Vercel Blob | Available on Hobby. | 1 GB storage, 10,000 simple ops, 2,000 advanced ops (uploads, lists), 10 GB transfer per month; 1,200 simple / 1,500 advanced ops per minute. Exceeding blocks Blob for 30 days. |
| Global Config (formerly Edge Config) | Available. | 50,000 reads, 250 writes per month on Hobby. |

Budget arithmetic for the demo LLM proxy on Upstash free: one request costs about 3–4
commands (per-IP counter, global counter, expiry, kill-switch read). 500K commands per
month is about 125K proxied model calls, far above what the ~$10 Otari budget can pay
for. Redis is not the bottleneck; the dollar cap is.
Sources: https://vercel.com/docs/redis (updated 2026-12-16),
https://upstash.com/docs/redis/overall/billing,
https://vercel.com/docs/vercel-blob/usage-and-pricing (updated 2026-12-16)

### Monorepo and root directories

Each Vercel project has a Root Directory. Files outside it are not served. The build step
can read files outside it only if "Include source files outside of the Root Directory in
the Build Step" is enabled.
Source: https://vercel.com/docs/monorepos/monorepo-faq

Proposed approach (to confirm in Phase 1): `tools/vendor.mjs` copies `packages/core/src`
and the unchanged runtime into each `sites/<site>/` folder, and the copies are committed.
Each site is then plain static files plus `api/` functions, deployable with no build step,
and also publishable on any static host. CI fails if a vendored copy differs from its
source.
