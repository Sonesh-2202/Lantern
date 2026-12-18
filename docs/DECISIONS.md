# Decisions

Decisions taken with the project owner. Newest first. Each one says where it is enforced.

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
| A7 Nebius failover terms checked | Done; decision needed (see below) | This entry |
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

### Nebius failover: findings (A7). Decision needed before Phase 5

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

**Decision needed from you.** Options: (a) a Nebius account paid from your own card, with a
spending cap, for the judging period; (b) the Builder credits, only if the proxy is shown as a
prototype and the EU AI Act question is answered in your favour; (c) no failover, with a clear
message when Otari is unavailable and the deterministic mode as the fallback.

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

### Inference failover (Phase 5)

Demo proxy: Otari `alibaba/qwen3.8-flash` first; server-side failover to Nebius AI
(`NEBIUS_API_KEY`, `NEBIUS_BASE_URL`, `NEBIUS_MODEL`) on Otari 401/402/429/5xx or
expiry. Otari credits expire 10 Jan 2027, before the 11 Jan deadline and judging, so
Nebius must carry the judging period. BYOK and deterministic mode stay fully working.
The Nebius endpoint URL and model name will be verified against Nebius docs in Phase 5,
not assumed.
