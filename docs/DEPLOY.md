# Deploy: four Vercel projects

Lantern deploys as four static sites with small serverless APIs: the hub and three desks. Each
site is its own Vercel project, built from one folder of this repository. No front-end build runs.
The only build step is `tools/gen-config.mjs`, which writes each site's origins from
`config/environments/production.json`.

| Project (suggested name) | Root Directory | Serves |
|---|---|---|
| `lantern-hub` | `sites/hub` | the hub page, `/api/llm/*` (the demo model proxy) |
| `lantern-hazard-desk` | `sites/hazard-desk` | the hazard desk, `/api/alerts` |
| `lantern-shelter-desk` | `sites/shelter-desk` | the shelter desk, `/api/shelters`, `/api/shelter-actions` |
| `lantern-care-desk` | `sites/care-desk` | the care desk, `/api/care` |

Do not change the Root Directory after the first deploy. Each folder's `vercel.json` already has
the build command, the output directory and the header and rewrite rules.

## Before you start

- The repository is on GitHub (see the commands in the hand-off message). The Vercel projects import
  from it.
- You have a Vercel account. Vercel's Hobby plan is for non-commercial use. Check its terms before
  you use it for anything else.
- You have an Otari API key for the hub (the demo model). Without it the hub runs in deterministic
  mode, and that is a complete plan.
- You have an Upstash Redis database for the shelter desk (free tier is enough for the demo). Note its
  REST URL and REST token.
- Node 22 or newer on your computer, to run the checks at the end.

## Step 1: create the four projects

For each row in the table above, do this once:

1. In Vercel, choose **Add New... > Project**, then **Import** the Lantern repository.
2. Set **Project Name** to the suggested name.
3. Set **Root Directory** to the folder in the table. Click **Edit**, choose the folder, and confirm.
4. Open **Build and Deployment > Root Directory**, and turn on
   **Include source files outside of the Root Directory in the Build Step**. The build reads
   `tools/` and `config/`, which sit outside the folder. (Vercel's monorepo FAQ describes this setting.)
5. Set **Framework Preset** to **Other**. Leave Build Command and Output Directory empty: `vercel.json`
   sets both.
6. Under **Settings > Functions**, leave the default maximum duration (300 seconds with Fluid compute).
7. Under **Settings > General > Node.js Version**, choose **22.x**.
8. Add the environment variables for this project in Step 2 before you click **Deploy**.
9. Click **Deploy**. The first build fails on purpose: `config/environments/production.json` has
   empty origins, and the build refuses to run with them. The message names each empty origin.

Vercel gives each project a production domain, for example `lantern-hub.vercel.app`. Copy the four
domains. If a name is taken, Vercel adds a suffix. Use the domain shown on the project's overview page.

## Step 2: environment variables

Set these in each project under **Settings > Environment Variables**, for **Production** and **Preview**.

| Project | Variable | Value |
|---|---|---|
| all four | `LANTERN_ENV` | `production` (required: the build stops without it) |
| `lantern-hub` | `OTARI_API_KEY` | your Otari key. Mark it **Sensitive**. |
| `lantern-hub` | `OTARI_BASE_URL` | `https://api.otari.ai/api/v1` |
| `lantern-hub` | `OTARI_MODEL` | `alibaba/qwen3.8-flash` |
| `lantern-hub` | `OTARI_CREDITS_EXPIRE` | `2027-01-10T23:59:59Z` (the date your credits end) |
| `lantern-hub` | `LLM_PROXY_MAX_CALLS` | `200` |
| `lantern-hub` | `LLM_PROXY_DISABLED` | `0` (set to `1` to switch the model off) |
| `lantern-shelter-desk` | `UPSTASH_REDIS_REST_URL` | the REST URL from your Upstash database. Mark it **Sensitive**. |
| `lantern-shelter-desk` | `UPSTASH_REDIS_REST_TOKEN` | the REST token. Mark it **Sensitive**. |

The shelter desk without the two Upstash variables still works. Its holds and ground reports then
live in memory on one server, and successful `op=find`, `op=get`, and `POST /api/shelter-actions`
answers include `storage: "memory-fallback"` and header `X-Lantern-Demo-Store: memory-fallback`
(error responses omit both).

`LLM_PROXY_MAX_CALLS` counts calls per function instance, in memory. Vercel can run several instances,
so this is not a global limit. The real limit on spend is your Otari account's credit. Set the Otari
budget there too.

## Step 3: the production domains into the config

Edit `config/environments/production.json` on your computer. Set each `origin` to the matching
domain from Step 1, with `https://` and no trailing slash. For example:

```json
"hub": { "origin": "https://lantern-hub.vercel.app", "label": "Lantern Hub" },
```

Set `hub.origin`, `desks.hazard.origin`, `desks.shelter.origin` and `desks.care.origin`. Then check the
values without writing any file:

```powershell
node tools/gen-config.mjs --env production --validate
```

It prints `config (production): valid.` when every origin is set and well formed. It names each
problem when one is not.

## Step 4: commit and push

Commit only `config/environments/production.json`. Do not commit the generated files: the
committed files hold local values, and the Vercel build writes the production values into its own
copy. Push to `main`. Vercel builds all four projects.

```powershell
git add config/environments/production.json
git commit -m "config: production origins for the four Vercel projects"
git push
```

The build runs `node ../../tools/gen-config.mjs --env "$LANTERN_ENV"` in each site's folder. It writes the
hub's manifest, its partner URLs, its network file, `hub-config.json`, `registry.json` and the
CORS and security headers in `vercel.json`, from the production origins. The build then publishes the folder.

## Step 5: check the deploy

When all four builds are green, run the checks against the live sites from your computer:

```powershell
node tools/post-deploy-check.mjs
```

It reads the production origins from the config and checks, for each site:

- the manifest answers and names its network, and `allowed_peers` is the set of desk origins
  (hub) or empty (desks);
- the network file loads and lists its tools (the hub's first tool is `lantern_hub_assistant`);
- the public manifest sends `Access-Control-Allow-Origin: *`;
- no published manifest or network file contains `localhost` or `127.0.0.1`.

Then for the desks, it makes a real read for Houston and runs the official readers:

- hazard: `/api/alerts` returns alert facts (this calls the national feeds, so it can take a little
  while on a cold start);
- shelter: `/api/shelters?op=find` returns shelter facts;
- care: `/api/care?op=find` returns care facts.

For the hub, it checks:

- `/api/llm/status` reports a known state, sends `Access-Control-Allow-Origin: *`, and holds no key;
- `/api/llm/chat/completions` answers `405` to a GET (this proves the rewrite reaches the proxy);
- `/` loads the page with its mode line;
- both drill links load: `/?drill=flood&start=1` and `/?drill=cyclone&start=1`.

Finally it runs the official `conformance/check_site.mjs` on each origin (scripted, so no model call),
and `check_partner.mjs` for each desk as the hub calls it. Those two need the challenge repository next
to this one (`../agentic-web`), or `--agentic-web <path>`. Use `--skip-official` to run only the HTTP
checks.

Each line starts with `PASS` or `FAIL`, with the reason. The script exits with 1 when any check fails.

If a check fails, fix the cause and push again, then run the script again. Typical causes:

| Failure | Cause and fix |
|---|---|
| `answered 401` on any URL | Deployment Protection is on for the production deployment. Turn it off in **Settings > Deployment Protection**. |
| `a local address is still in a published file` | The config still has a local origin. Check `production.json`. |
| `Access-Control-Allow-Origin is missing` on a manifest | The file is not in the `vercel.json` list. Add its path in `tools/gen-config.mjs` and regenerate. |
| `answered 404` on `/api/llm/status` | The hub's rewrite is missing. Check that the hub's `vercel.json` has it. |
| `the reader refused the answer` | The desk's answer changed shape. Compare with `packages/core/src/facts.js`. |
| `hub calls ... check_partner` fails | `allowed_peers` does not list that desk. Check the config, then redeploy. |

## Step 6: record the result

Put the output of `node tools/post-deploy-check.mjs` in `docs/SUBMISSION.md`, with the date and the
four production domains. That is the evidence for the "public URLs" line.

## Known limits

- The hub's budget counter and the proxy's call cap are per function instance. They are not global.
  Otari's own credit is the real limit.
- Vercel's Hobby plan has its own allowances. A team that goes over them can be paused for a time.
  Keep `/api/alerts` cached (complete responses send `s-maxage` and `stale-while-revalidate`; partial responses send `s-maxage=60`), and watch the usage page.
- The local check (`node tools/post-deploy-check.mjs --env local`, with the four local servers running)
  uses the same checks. The official `check_site` needs `--local-site` there, which the script adds.
- Preview deployments use the production config, so a preview hub calls the production desks. Use
  previews only for reading pages, or turn them off.
