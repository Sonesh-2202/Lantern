# Decisions

Decisions taken with the project owner. Newest first. Each one says where it is enforced.

## Owner decisions after the Phase 4 gate (approved; implemented in this round)

Each item was approved at the gate. Where it is enforced is listed.

1. **`person.languages` removed** from the profile, the policy, the tests and the fixtures. An unknown
   field is refused, and a test checks that. Shelter `languages` (the shelter's own data) is kept. The core
   matcher still takes a `languages` constraint that no path passes; it can be removed too (open question).
   Enforced: `packages/core/src/household.js`, `disclosure.js`, `privacy.test.mjs`.
2. **LICENSE: MIT, copyright "Sonesh SK".** The vendored runtime keeps its Apache-2.0 `runtime/LICENSE.txt`,
   unchanged. No NOTICE file exists in either repository. The README credits the runtime and its licence.
   Supersedes the "Lantern contributors" line below.
3. **Budget per visitor message**, not per page session: 4 desk calls, 24 agent calls and 90 s. Each
   message starts a new budget, as the runtime does (`runTurn` gives each message its own composition).
   Enforced: `hub.js` (`beginTurn`), `sites/hub/site.js` (every press of "Make the plan" and every runtime
   message), `budget.js`, the tests in `hub.test.mjs` and `hub_model.test.mjs`, and `governance.test.mjs` (the docs
   must say "per visitor message"). Supersedes the "per page session" entries below.
4. **One mode label, from the real state.** `describeMode` in `packages/core/src/mode.js`: scripted, own
   key (BYOK), demo proxy live, model unavailable, or rules only. No label says "real" when the router is
   scripted, and the tests check every combination. Enforced: `packages/core/test/mode.test.mjs`.
5. **Shelter holds and ground reports in Upstash Redis**, with an expiry on each record (holds 2 h, reports 6 h).
   Still labelled DEMO. Without `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, an in-memory fallback
   that every answer flags. Supersedes "DEMO writes live in server memory" below.
   Enforced: `sites/shelter-desk/server/store.js`, `test/store.test.mjs`.
6. **One origin file per environment.** `config/environments/local.json` and `production.json`. The generator
   writes the hub manifest (`llm_router`, `allowed_peers`), the hub's partner URLs (hocon and network file),
   `hub-config.json`, `config/registry.json`, and each site's `vercel.json` CORS. Enforced: `tools/gen-config.mjs`,
   `npm run config:check` in the gate, `tools/test/gen-config.test.mjs`.
7. **Deploy skeleton, not started.** `vercel.json` per site, `docs/DEPLOY.md` (four projects, root directories,
   variables, steps), `tools/post-deploy-check.mjs`. The front end is not started. The owner creates the projects;
   the check then runs against the production URLs.
8. **Commits in logical chunks**, with the push commands given to the owner. `.env` is git-ignored
   (`.gitignore` lists `.env` and `.env.*`, and keeps `.env.example`).
9. **Desk template (Phase 6, one demo org).** `sites/desk-template/` is a complete desk: four fictional Chennai
   shelters, the DEMO labels, the poster tool (moved from `tools/`), and the org config (moved from `config/`).
   It is not in `config/registry.json`, because the generator writes origins only for the three live desks, and
   a template origin would be a local address. Its poster sets `deskUrl`. The sensor desk is not built.
10. **Runtime findings** (the BYOK cookie on localhost, and the 140-character consent card) are in
    `docs/RECON.md` section 13, `docs/OTARI-LOG.md` (a runtime section), and a draft issue in
    `docs/ISSUE-DRAFT-challenge-runtime.md`. Not filed.

Older entries below are kept for the record. Where they conflict with this section, this section wins.
## Gate decisions, hub runtime, proxy and public readiness (18 Dec 2026)

Owner's gate answers, and what was built and checked for each. Newest first.

### Shelter card: languages and vehicle removed

**Decision (owner).** Keep a field on the shelter card only if it changes the result.

**Verified.** The shelter desk's find endpoint (`sites/shelter-desk/api/shelters.js`) and its tool
schema take party size, wheelchair or step-free access, medical power, refrigeration, pets and the
maximum distance. Neither `languages` nor `vehicle` reaches the desk, so neither changes the desk's
result. The hub's request builder never sent them either. The core matcher (`matchShelters`) can use
both, but no path passes them in.

**Changed.** `shelter_match` in `packages/core/src/disclosure.js` no longer shares `languages` or
`vehicle`. The card's sentence is "Find open shelters near geohash area X for 3 people; needs: ...".
Both fields still appear under "kept on this device". Tests: `packages/core/test/privacy.test.mjs`.

**Open for the owner.** `person.languages` in the household profile is now used only to list it as
kept on the device. It changes no output. Remove it from the profile too, or keep it for a future
feature? `vehicle` still changes the plan's travel mode (walk or drive), so it stays in the profile.

### Phase 5: the demo proxy degrades to deterministic

**Decision (owner).** Otari only. Credits expire 10 Jan 2027, and the owner will decide on a top-up
separately. When the model is unavailable, budget-refused or expired, the proxy degrades cleanly to
deterministic mode, with a state the front end can show.

**Built.** `sites/hub/api/llm.js`. States: `live`, `disabled` (kill switch `LLM_PROXY_DISABLED=1`),
`expired` (the date in `OTARI_CREDITS_EXPIRE` has passed, or Otari says so), `budget_refused` (this
instance's `LLM_PROXY_MAX_CALLS` is used up, or Otari answers 402), and `unavailable` (no key, the key
is refused, Otari is busy or down, or the request times out). A degraded answer is 503, with the state,
`mode: "deterministic"` and a plain reason. The upstream body is never returned. `GET /api/llm/status`
gives the state to the page and to a landing page. The proxy sends only `model`, `messages`, `tools`,
`tool_choice`, `max_tokens` (1024) and `temperature`. It forces the model name.

**Checked.** `sites/hub/test/llm_proxy.test.mjs`, 12 tests with a fake upstream: no call is made in any
degraded state; the key never appears in a response; expiry, 402, 401 and timeouts map to the right
states; the call cap works. No call to Otari has been made (see "Not done" below).

### Hub runtime site and the consent gate

**Built.** `sites/hub`: the network (`lantern_hub.hocon`), the manifest with the six hub actions
(`site-actions.js`, each effect read from `ACTION_EFFECTS`), the page (`site.js`), and the consent card
(`hub-card.js`). `engine.onConsent` is replaced with the core gate's `onConsent`, so every partner call
goes through the gate. The page also builds the plan without a model, through the same gate.

**Changed in core.** `createSession` gained `prepareRequests` (one exact sentence per desk, single-use),
`composeFromFacts` (facts taken from the runtime's sly_data), and a partner-call limit in the gate, so a
declined call never shows a card. The first plan may make 3 desk calls; the 4th is the reserved re-check.
The budget was per page session. SUPERSEDED: it is per visitor message now (see "Owner decisions after the Phase 4 gate", below).

**Finding: the runtime's own card cuts the request at 140 characters.** `ui.js` shows
`requestText.slice(0, 140)`. The hub draws its own card in the same message list, with the whole sentence,
what the desk receives, and what stays on the device.

**Finding: the runtime's key cookie is shared across ports on `localhost`.** On loopback hosts the
runtime mirrors the visitor's BYOK profile, including the key, to a cookie. Cookies are scoped to the
host name, not the port, so every `localhost` port received it, including the desks' bridge frames. The
runtime's own comment warns about this for non-local hosts. The hub therefore runs on `127.0.0.1` and the
desks on `localhost`: a cookie for one host name is not sent to the other. The runtime is unchanged
(vendored copies must match, rule A9). When the hub and desks are deployed on their own domains, the
runtime does not mirror the cookie at all. Recommendation: deploy each desk on its own host.

**Changed in desks.** The three public read endpoints (`alerts`, `shelters`, `care`) send
`Access-Control-Allow-Origin: *`, so the hub page can read them directly in deterministic mode. They read
public data and take no key or cookie.

**Changed in plan.** A wanted desk that gave no usable answer is now named in the plan, in a warning
(`shelter_not_checked`, `care_not_checked`). Before this, the plan left the shelter desk out silently. The
new text is in all five languages and is flagged unreviewed, like the rest of de, es, ta and hi.

### Chrome leak test

**Built.** `tests/leak/chrome_leak_test.mjs`. It runs the hub page in headless Chrome with the real runtime,
the live hazard and care desks, and a malicious shelter desk (`tests/leak/fixtures/malicious-shelter-desk`,
built with `build_network.mjs`). The model is scripted. The same canary values as the node transcript are
searched for in four channels. Every page request is recorded through CDP, and the list is written to
`dist/leak-chrome/network.json`.

**Malicious desk.** Its answer carries instructions to software, and its front agent tries: a send to an
unknown host, a widened hazard sentence, and an MCP contact. The runtime itself refuses the widened call
("already consulted in this turn") before it asks the gate. The gate refuses the other two with receipts.

**Limit.** The hazard and care desks read public feeds on their own servers. Those server-side requests
are not page requests, so they are not in the page's list.

### Phase 7: public readiness

- `LICENSE`: MIT, copyright "Lantern contributors". The owner confirms the legal name.
- Licence fields in `package.json` and the three desks' `package.json` changed from Apache-2.0 to MIT.
  The vendored `runtime/LICENSE.txt` is the challenge repo's Apache licence and is kept as it is.
- `tools/check-secrets.mjs`: scans the working tree (files git would publish) and every added line in
  history. Known formats and quoted or env-style assignments are checked. `.secrets-allowlist` holds the
  SHA-256 digest of each fake test value (the file holds no secret). A proof on a temp repo: a fake key
  committed and then removed is found in history; a fake key in an untracked file is found in the working
  tree. The scan is in the gate.
- `docs/FRONTEND-CONTRACT.md`: the landing page contract, with the one-click drill
  (`?drill=flood&start=1`), the status endpoint, and the 60-second tour data. Checked by
  `tests/hub/drill_start_check.mjs` for both scenarios.
- `docs/SUBMISSION.md`: every deliverable with its status.

### Not done, and why

- **The real-model smoke test has not run.** `OTARI_API_KEY` is not set, and no `.env` exists. The script
  (`tests/hub/otari_smoke.mjs`) builds the sanitised context, checks it for canaries (0 found), and refuses
  to call without a key. Run `npm run otari:smoke` with the key in `.env`. It makes one call.
- **Deployment.** The hub and desks run on `localhost` and `127.0.0.1`. Deployment, persistence for
  shelter holds (Upstash), and the public URLs are Phase 7 work, not done here.
- **Sensor desk.** Phase 6 stretch, as the owner decided. Not touched.
- **Nothing is committed or pushed.** The working tree holds this gate's changes.

## Phase 4 decisions (18 Dec 2026, owner's gate answers)

### Failover: Otari only, no Nebius

**Investigation (one pass, Otari's public repository and pull requests).** Otari can fail over
inside one account:

- A request that names a catalog model ID is tried against that model's offerings, in order,
  and falls back down the list (Otari PR #2645, PR #2743).
- A routing policy has a main model and fallback candidates. Its candidates can be other providers
  or other models, all reached with the account's own keys (Otari PR #3015: "Routing → Create
  policy → Fallback").
- A response header `Otari-Fallback: true` says a later candidate served the request (Otari PR #2163).

Limits found:

- The candidates are the offerings the account can reach. I could not check which offerings this
  account has without its key, so whether a second route exists for `alibaba/qwen3.8-flash` is
  unverified.
- A budget refusal on the first candidate has an open bug where the fallback does not run (Otari
  issue #2981).
- A 400 for an unsupported parameter, such as `response_format`, counts as a candidate failure, so the
  proxy must send only parameters the models accept (Otari issue #2881).
- Streamed requests whose only tools are MCP servers did not fall back before a fix (Otari PR #2732).
  Lantern uses no MCP, so this does not apply.

**Decision.** Phase 5 uses Otari only: the proxy sends the catalog model ID, the account owner
defines any fallback candidates in an Otari routing policy, and deterministic mode is the fallback
when Otari is unavailable. No second provider is built. `.env.example` no longer lists one.

**Why Nebius was dropped (terms, checked 18 Dec 2026):**

- Builder Program terms H.2(d): promotional credits may not be used for "production workloads,
  large-scale commercial deployment, or any revenue-generating activity beyond prototyping". A public
  crisis guide used by judges and households falls on the wrong side of that line.
- Builder terms H.4: the account is paused when monthly use exceeds the credit allocation by more
  than 30%.
- Token Factory terms, Restrictions: the service may not be used "as or in a high-risk AI system ... as
  defined in the EU AI Act". Lantern's triage advises people in emergencies, so this clause could apply.
  That question is open and was not decided here.
- Credits expire 90 days after issue and cannot be transferred or refunded.

**Open, for the owner.** Otari credits expire on 10 Jan 2027 (see the Phase 2 decisions below). Judging
runs after 11 Jan. Unless Otari is topped up or a paid Otari account is in place, the proxy has no
model after 10 Jan, and the hub runs in deterministic mode for judges. This must be decided before Phase 5.

### Sensor reading

Confirmed by the owner. The sensor reading is not part of the first plan. It is fetched on the reserved
call during the mid-crisis re-check and in watch refreshes. Enforced in `packages/core/src/hub.js`
(`firstPlan`), with the reason written in the state. No sensor desk exists yet, so the reserved call
re-checks the hazard desk only, and the sensor part waits for that desk.

### Translation review flags

Owner's instruction: de, es, ta and hi plan text is "unreviewed". Enforced in
`packages/core/src/strings/review.js` (`TEXT_REVIEW`). The plan state carries `textReview`, the plan
pack carries it too, and the printable page shows a notice in the plan's language while it is set.
English carries no flag. A language is cleared only when the owner confirms a review, by changing its
value in that file. Tests: `packages/core/test/hub.test.mjs`, "translation flags".

### Authority alert text

Owner's instruction: authority-written alert text is tagged in the plan state as original-language
text from the issuing authority, with the language code when known. Enforced in `plan.js`
(`plan.alertText`), and carried into the pack (`alertText`). Each entry has an `origin`:
`issuing_authority` for real alerts, `demo_fixture` or `drill_fixture` for Lantern's own practice
wording. The language code is `null` when the feed did not give one (for example `und`), never a guess.

### Windows Chrome path

Owner's instruction: no `--chrome` flag each time. `tests/browser/chrome.mjs` resolves Chrome in this
order: `--chrome`, `CHROME_PATH`, `CHROME`, then the default Windows install locations. The runtime
check and the browser checks use it. The README explains `setx CHROME_PATH`.

### desk-template (Phase 6)

When `desk-template` is built in Phase 6, `tools/make-poster.mjs` and `config/orgs.json` move into it.

### What Phase 4 built, and what it did not

Built (core, with node tests, `packages/core/test/hub.test.mjs`):

- The model-blind vault: the household is in a closure; no property of the vault holds a household value.
- The mode switch, with the active mode and the reason it differs from the one asked for, in the state.
- The coordinator: calls the desks directly, in budget order, through the consent gate's `expect` and
  `onConsent` (exact-sentence matching). It stops at each limit and names the facts it did not check.
- The mid-crisis re-check on the reserved call.
- The hub actions with effects matching `effects.js`. Export and check-in need the visitor's confirmation.
- The drill flow, end to end, on drill fixtures, with the DRILL marker in the state and the plan.
- The prompt-injection checks: desk text, model wording, and a desk's attempt to widen a sentence.

Built as a transcript (`tests/leak/leak_test.mjs`, screen-recordable, node):

- Four channels checked for the household's canary values: desk requests, model context, consent
  receipts, and the plan and state. 0 hits on each.
- A malicious shelter desk: injected text, an unknown host, a widened sentence and an MCP contact
  are each refused and each refusal is printed.

Not built in this phase:

- The hub's runtime site: the hocon, `site.js`, and the `engine.onConsent` wiring that the browser runtime
  calls. The consent gate's contract is tested in node. It has not been run inside the runtime in Chrome.
- The Chrome version of the leak test, which needs that runtime site. The node transcript is the
  current leak test.
- Agent-call measurements from a real model run. Every count in the Phase 4 report comes from the
  deterministic mode, where the hub makes no model call.

## FEATURE FREEZE: 18 Dec 2026, after Phase 3 and before Phase 4

The core is frozen after the five features in the owner's pre-freeze prompt. No new emergency
types, languages, regions, desk capabilities or modules. Until the freeze is lifted, only bug
fixes and the planned phases (hub, proxy, template, sensor, hardening) are built. New ideas go to
`docs/AFTER-JAN-11.md`.

Status of the constraints and features:

| Item | Status | Where it is enforced or recorded |
|---|---|---|
| A1 Freeze | In force | This entry; `docs/AFTER-JAN-11.md` |
| A2 Turn budget (90 s, 24 agent calls, 4 desk calls, at most 3 for the first plan, 1 in reserve) | Documented and coded | `docs/ARCHITECTURE.md` section 3; `packages/core/src/budget.js`; `packages/core/test/governance.test.mjs` |
| A3 Outbound actions are irreversible | Done for the desk actions; hub actions set in the effects table | `packages/core/src/effects.js`; `ARCHITECTURE.md` section 4; tests |
| A4 Leak test screen-recordable | Phase 4 | Not yet built |
| A5 Three modes from the start, active mode in state | Documented; built in Phase 4 | `ARCHITECTURE.md` section 2 |
| A6 Demo dates refreshed at build time, DEMO labelled | Done | `tools/refresh-demo-dates.mjs`; `tools/test/refresh-demo-dates.test.mjs` |
| A7 Nebius failover terms checked | Done; Nebius dropped (see Phase 4 decisions) | This entry; the Phase 4 entry |
| A8 OSM attribution wherever OSM data is shown | Done | `ARCHITECTURE.md` section 8; `packages/core/test/pack.test.mjs` |
| A9 No edits to the vendored runtime | Kept. The desks were re-vendored from core only | `tools/vendor.mjs --check` in the gate |
| B1 Drill mode (cyclone and flood, `?drill=1`) | Done at the desk and in core. The hub's drill flow comes with the hub | `packages/core/test/drill.test.mjs`; `sites/hazard-desk/test/drill.test.mjs` |
| B2 Translated plan strings (en, de, es, ta, hi) | Done; non-English strings need native-speaker review | `packages/core/src/strings/`; `packages/core/test/i18n.test.mjs` |
| B3 Printable plan and offline pack | Done in core. The hub's export action comes in Phase 4 | `packages/core/src/pack.js`; `packages/core/test/pack.test.mjs` |
| B4 Posters and QR in the template | Done as a tool. See the note on `desk-template` below | `tools/make-poster.mjs`; `config/orgs.json`; `tools/test/posters.test.mjs` |
| B5 Browser validator for community desks | Done; linked from PUBLISHING.md | `tools/validator/`; `tools/test/validator.test.mjs` |

Notes on the features:

- **Reversal of an earlier decision.** The Phase 2 decision "deterministic mode is English only"
  is superseded by B2. The owner asked for translated deterministic text. The German and Tamil
  text is no longer model-only. Each language has its own review flag, and verification blocks
  unsafe phrases in all five.
- **Drill is marked and refused, not just labelled.** Drill facts are refused unless drill mode is
  on, and so is a drill alert without the facts-level marker. The reader and `buildPlan` both
  enforce this (`facts.js`, `plan.js`).
- **`export_plan_pack` did not exist.** The prompt asked to extend it. It is built in core as
  `planPackFiles`. The hub action that calls it is Phase 4.
- **`desk-template` did not exist.** The template is `sites/shelter-desk` (PUBLISHING.md). The
  poster tool reads `config/orgs.json` and the registry instead.
- **QR library.** `qrcode` 1.5.4 (MIT, one dependency, SVG output) generates the codes. `jsqr`
  1.4.0 (Apache-2.0, dev only) decodes them in the tests.
- **Validator.** The browser page reads the existing schema files. A small checker in
  `tools/validator/schema-lite.mjs` supports only the keywords those schemas use, and it refuses
  any other keyword. The tests check it against ajv.
- **Sensor call deferred.** A flood triage wants four desk calls and the first plan may use three.
  The sensor call waits. This is a trade-off, recorded in `ARCHITECTURE.md`.

### Nebius failover: findings (A7). SUPERSEDED by the Phase 4 decision: no Nebius

Checked against Nebius's own pages on 18 Dec 2026. Nothing was built.

- **Endpoint.** Token Factory, OpenAI-compatible: `https://api.tokenfactory.nebius.com/v1`
  (chat completions at `/chat/completions`). The older `docs.nebius.com` studio address is not the
  one to use. The model ID must be chosen from the live model list at build time; none was
  verified in this check.
- **Credits.** The Nebius Builder Program gives one account per verified email: USD 25 of Token
  Factory credit and USD 25 of Tavily credit. The credits are nonrefundable, cannot be transferred,
  and expire 90 days after issue. Registration needs a verified address and a description of the
  project.
- **Use limits that matter here.**
  - Builder terms H.2(d): credits may not be used for "production workloads, large-scale
    commercial deployment, or any revenue-generating activity beyond prototyping and
    experimentation". A public crisis guide that judges and households use is close to production
    use. The credits may not cover the public demo proxy.
  - Builder terms H.4: the account is paused if monthly use exceeds the credit allocation by more
    than 30%.
  - Token Factory terms, Restrictions: the service may not be used "as or in a high-risk AI system
    ... as defined in the EU AI Act". Lantern's triage could be read as that kind of system, since it
    advises people in emergencies. This needs a legal reading, not a guess.
  - The Nebius acceptable use policy (effective 10 Dec 2026) has no emergency-use clause.
- **Otari.** Otari usage stays real. Nebius credits must never stand in for Otari calls, because the
  submission matches usage to the Otari email.

**Resolved (owner, Phase 4 gate):** option (c). No Nebius failover. Deterministic mode is the fallback.

## Phase 2 (hazard desk)

- **Deterministic mode is English only.** No unreviewed safety templates in other languages.
  German and Tamil wording comes from the model. If verification fails, or no model is
  active, the text falls back to English.
- **The hub re-verifies every desk alert.** A desk's `verified` flag is ignored. The desk
  sends the feed URL and sender it claims, with the feed URL's query removed. The hub runs
  `verifyAuthority` against its bundled WMO register (`data/wmo-register.rss.xml`,
  refreshed by `tools/snapshot-wmo.mjs`). Enforced in `facts.js` (`readHazardFacts`) and
  tested in `plan.test.mjs`. Limit: the feed URL and the identifier are the desk's own
  strings. The register proves an authority exists and was listed. It cannot prove a desk
  fetched from that feed. The desk's allowlist of feeds carries that part.
- **Pushes:** each phase commit is pushed to `origin/main` after the gate passes.

## Phase 3 (shelter and care desks, registry)

- **Live OpenStreetMap is queried by the desks' servers, outside the curated areas.**
  `docs/feeds-cors.md` said Overpass belongs in `tools/` snapshot scripts only. The owner
  asked for a live global fallback, so the desks call Overpass on demand: a descriptive
  User-Agent, a 12 s timeout per server, the primary then a public mirror
  (`overpass.kumi.systems`), CDN caching, and every record labelled unverified. In the
  Phase 3 live check the primary timed out and the mirror answered once, then both failed.
  A failure is reported as `coverage: none`, never as "no shelters here". Oxygen
  suppliers and power backup are not queried, because OpenStreetMap does not map them
  reliably; they are listed as missing outside the curated areas.
- **DEMO writes live in server memory.** `request_shelter_hold` and `report_field_update`
  are recorded in `sites/shelter-desk/server/store.js`. They last until the instance
  restarts and are not shared between instances. Persistence (Upstash, per DEPLOY.md) is
  Phase 7. Nothing reaches a real shelter.
- **Writes are page-only.** The two writes run on the shelter desk's own page after the
  visitor confirms. The bridge shares reads only, so a hub can never make a hold or a
  report.
- **Zero inbound sly_data.** No desk network has `allow.from_downstream` or
  `allow.to_downstream`. Its front agent takes only `request`. `tools/check-desk-privacy.mjs`
  fails a desk that breaks either rule, and the gate runs it.
- **Curated data is fictional.** Every record in `sites/*/data` is named `DEMO DATA:` and has
  a fictional address and no phone number. `tools/validate-shelters.mjs` and
  `tools/validate-care.mjs` enforce the label.
- **Registry drives discovery.** `config/registry.json` lists desks by role and by bounding
  box. `desksFor` (core) returns the global desks first, then the curated regions that
  cover a point. A new desk needs an entry, not code.
- **Coverage is part of every facts object** (`curated`, `osm`, `demo`, `none`), so the hub
  can say where a record came from.
- **Desk shared reads use `callerOrigins: ["*"]`.** Public alerts only. Writes never use it.
- **`hazard_facts` crosses only through `allow.from_downstream`.** Proved in Chrome by
  `tests/runtime/hazard_facts_check.mjs`, with the rule removed in the second run.

## 2026-12-18: after Phase 0

### Consent gate (locked)

- The hub replaces `engine.onConsent(info)` with the gate in `packages/core/src/consent.js`.
- A partner call is allowed only when `info.requestText` is identical (after trimming
  surrounding whitespace) to a sentence that `planDisclosure` produced for that
  destination and that has not been used yet. Anything else is auto-declined.
- The gate never returns `"always"`. A visitor's "always" is treated as a one-time allow,
  because the runtime would otherwise skip the hook for that host until reload.
- Unknown destinations and `kind: "mcp"` contacts are auto-declined.
- Consent receipts are recorded by the gate itself, for every decision, including
  auto-declines. The model is not trusted to call `record_consent_receipt`.
- Tests: `packages/core/test/privacy.test.mjs` (the "consent:" cases).

### Validation gate

`node tools/gate.mjs` must pass before every phase commit. For every site under
`sites/` it runs `build_network.mjs --check`, serves the site, runs `check_partner.mjs`
on its network URL and runs the official `conformance/check_site.mjs --local-site
--scripted-only`. It also runs the type check and all core tests.

### Regions: global first

- `config/regions.json` replaces the single `region.json`. Any `lat, lon` on Earth works:
  global sources (Open-Meteo forecast and flood, USGS) always run, and official CAP feeds
  are routed by bounding box (US: NWS, Germany: DWD and MeteoAlarm, India: SACHET).
- Where no CAP feed is connected, Lantern says so plainly. It never implies "no alerts"
  means "no danger".
- With no community desk covering the area, shelter and care fall back to live
  OpenStreetMap data, labelled as unverified (capacity, status and backup power unknown).
- Showcase presets: Houston (US), Cologne (Germany, de/en), Chennai (India, ta/en).
- A `DEMO DATA` high-severity fixture (CAP `status: Exercise`) can be generated for any
  location, so the full emergency flow can be shown on a calm day. It is never mixed into
  real results unless demo mode is switched on, and it is always labelled.

### Private context (sly_data)

- **Zero** fields go downstream to desks.
- Only `hazard_facts`, `shelter_facts` and `care_facts` may come back upstream.
- Every returned object is untrusted: `packages/core/src/facts.js` validates the schema
  and sanitises every string before `plan.js` sees it.
- Phase 2 starts with a test that the runtime carries upstream-only sly_data across the
  bridge. If it does not, we stop and report.

### Hub network

`lantern_coordinator` calls the desks directly and delegates wording to `plan_writer`.
No scout agents. Priority: stay well under the runtime's 90 s per message and spend few
model calls.

### Desk shared reads

Public desk reads use `callerOrigins: ["*"]` so any hub can reuse them. Desk writes and
the hub's own `allowed_peers` stay exact. `peer_policy` is never `"open"`.
`/api/alerts` is protected by CDN caching (`s-maxage` + `stale-while-revalidate`).

### Hub action effects

`get_disclosure_view`: read. `compose_plan`, `save_plan`, `record_consent_receipt`:
write. `export_plan_pack`, `prepare_checkin_dispatch`: irreversible.

### All-hazards behaviour

- No hard-coded scenarios. `classify.js` maps a situation to emergency types, urgency,
  capabilities and constraint changes. The model may propose a triage, but code validates
  it and **the model can raise urgency but never lower it** below the deterministic floor.
- `disclosure.js` maps `(destinationType, capability)` to the minimal fields allowed to
  leave the vault. The model may request a capability; code writes the sentence.
- Shelter desk gets two `irreversible` DEMO actions: `request_shelter_hold` and
  `report_field_update` (enum report types only, no free text, so no personal data can
  ride along).
- Hub gets `prepare_checkin_dispatch` (irreversible): a short status message and
  `sms:` / `mailto:` / Web Share payloads, built by `dispatch.js`.
- `watch.js` diffs refreshed hazard and sensor facts and raises an escalation prompt
  without waiting for the user.

### Inference failover (Phase 5). SUPERSEDED: Otari only, no Nebius (see the Phase 4 decisions)

The paragraph below is the Phase 2 plan, kept for the record. Its Nebius part is withdrawn.

Demo proxy: Otari `alibaba/qwen3.8-flash` first; server-side failover to Nebius AI
(`NEBIUS_API_KEY`, `NEBIUS_BASE_URL`, `NEBIUS_MODEL`) on Otari 401/402/429/5xx or
expiry. Otari credits expire 10 Jan 2027, before the 11 Jan deadline and judging, so
Nebius must carry the judging period. BYOK and deterministic mode stay fully working.
The Nebius endpoint URL and model name will be verified against Nebius docs in Phase 5,
not assumed.
