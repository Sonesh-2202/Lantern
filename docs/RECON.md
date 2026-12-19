# RECON: how the challenge runtime really works

Phase 0 findings, written before any Lantern code. Where this differs from the build
prompt, the repo wins; the differences are listed in section 10.

## 1. What was read and run

- Repo: `cognizant-ai-labs/agentic-web` at `0cd82ff` (tag `0.2.3`), up to date with
  `origin/main` on 2026-12-18. Cloned at `../agentic-web` next to this project.
- Read: `README.md`, `docs/worldwide_agentic_web_mvp_spec.md` (MVP Profile 0.3,
  18 Nov 2026), `skills/agentify-website/SKILL.md`, all of `references/` (linking, site
  actions, bundle and hosting, network design, live URL mode), `runtime/README.md`,
  `templates/` (site.js, network.hocon, bridge-actions.js), the Marrow Point example
  manifests, `docs/providers/otari.md`, `conformance/README.md`, and the runtime code
  paths cited below.
- Runtime: a patched copy of nsdeploy's browser runtime at nsdeploy commit `53a787c`.
  Protocol name `nsdeploy`.
- Environment: Windows, Node 24.19, Chrome 159, no Vercel CLI, no `gh`.

### Marrow Point sites

Served exactly as the README says, on three host names:

```text
node skills/agentify-website/scripts/serve_site.mjs examples/guesthouse_agentified --port 8080 --open-as 127.0.0.1
node skills/agentify-website/scripts/serve_site.mjs examples/harbor_tours_agentified --port 8081 --open-as localhost
node skills/agentify-website/scripts/serve_site.mjs examples/marrow_point_pizza_agentified --host ::1 --port 8083
```

| Check | Result |
|---|---|
| `check_partner.mjs http://127.0.0.1:8080/tidewhistle_guesthouse --origin http://localhost:8081` | `OK: ... can be called from http://localhost:8081.` |
| `check_partner.mjs http://localhost:8081/marrow_point_harbor_tours --origin http://[::1]:8083` | OK |
| `check_partner.mjs http://[::1]:8083/little_oven_pizza --origin http://localhost:8081` | OK |
| `build_network.mjs .../marrow_point_harbor_tours.hocon --manifest ... --check` | `OK: these files are up to date` |
| `conformance/check_site.mjs http://localhost:8081/ --local-site --scripted-only` | `Result: PASS` (P4 WARN only) |

The partner server's `--log` showed what a caller fetches before running a partner:
`agent-manifest.json`, the network file, `links.json`, `bridge/action-bridge.html`,
`runtime/action-bridge.js`, `bridge/agent-manifest.json`, `bridge/bridge-actions.js`. All
with `Origin` set, no `Authorization` header and no cookies.

**The official validator already exists:** `conformance/check_site.mjs`. Judges run the
same script after submissions close. It runs on Windows (README says "untested") with
Chrome 159. It needs `--local-site` for loopback sites.

## 2. Published files

### `agent-manifest.json`

Read by the runtime (`references/bundle_and_hosting.md`, "The manifest"):

- `networks[0].name`, `.front_man`, `.hocon` (`./<network>.network.json`),
  `.description` (shown as the first chat line until a key is set), `.sample_queries`
  (public metadata only).
- `brand`, `theme.primary`.
- `llm_router.base_url`, `.byok_router`, `.mock`, `.publisher_funded`.
- `allowed_peers` (exact origins, with port) and `peer_policy.mode` (`"closed"`).
  The runtime refuses any peer origin not listed (`engine.js`, `_assertAllowedPeer`).
  Each hop is checked against the `allowed_peers` of the network making the call.
- `deployment.mode: "static"`.
- `actions.version: 1`, `.module`, `.bridge: "./bridge/action-bridge.html"`,
  `.agentTools` (action names that become `website_<name>` tools).
- `linking` and `agent_mcp` are copied into discovery files; the runtime ignores them.

### `<network>.network.json`

Built from `<network>.hocon` by `build_network.mjs` using the runtime's own HOCON parser.
Only the browser HOCON subset: no includes, no substitutions. Shared text goes in
`commondefs.replacement_strings` and `{placeholder}` (expanded once). Top-level keys used
by the examples: `metadata`, `llm_config.model_name`, `max_steps` (default 12), `cruse`,
`link_labels` (partner URL to consent-card label), `commondefs`, `tools` (agents).
Each agent: `name`, `function.description`, `function.parameters` (a `request` string),
`instructions`, `tools`, optional `allow` (sly_data rules). The build adds a toolbox agent
per `website_*` name. Never edit generated files.

### `links.json`

Publisher-owned map from symbolic names to peer network URLs. The skill says not to use
link slots for partners: name the full network URL in `tools` instead. We will publish an
empty `links.json` per site.

### Discovery files

`agent-mcp.json`, `.well-known/nsdeploy.json`, `.well-known/nsdeploy-agent.json`, written
by the build. Optional; the runtime does not read them.

### Hosting headers

`Access-Control-Allow-Origin: *` on the manifest, network file, `links.json`,
`agent-mcp.json` and the two `.well-known` files. Not on business endpoints.
`runtime/sandbox-worker.js` needs
`Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`.
No `X-Frame-Options` or `frame-ancestors` on `bridge/` (callers frame it). A page CSP must
allow the LLM router in `connect-src` and each partner origin in `connect-src` and
`frame-src`. The runtime supports Trusted Types with policy `agentify-website`.

## 3. Actions and effects

- A site registers actions in `site-actions.js` via `registerActions(actions)`.
  Fields: `name`, `description`, `inputSchema` (restricted JSON Schema subset: no
  `pattern`, `additionalProperties` only `false`, depth 8), `effect`, `availability`,
  `timeoutMs` (default 180 s), `slyData {reads, writes}`, `execute(args, context)`
  returning JSON up to 64 KB.
- **Only `irreversible` asks the visitor.** `read` and `write` run immediately with no
  dialog (`references/site_actions.md`, "Choose the effect carefully"). The skill itself
  flags this as a gap against spec §3.1.
- An irreversible tool is offered only when the page provides a confirmation callback
  (`engine.onActionConfirm`). `site.js` can replace it with its own dialog.
- The model sees a receipt: `succeeded` (with `result`, possibly `{ok:false, reason}`),
  `cancelled`, or `unknown` (threw or timed out: must not retry).
- `slyData`: an action reads named private fields from `context.slyData` and writes new
  ones through `result.sly_data`. The runtime strips `sly_data` from the result before
  the model reads it. **No model request ever contains sly_data**
  (`runtime/README.md`, "Private context").

## 4. Calling a peer: the real flow

From `references/linking.md` and `runtime/runner.js`, `dispatchToolCall`, `kind: "remote"`:

1. The calling agent lists the peer network URL in its `tools`. The model sees a tool
   named after the URL path (for example `hazard_desk` for
   `https://hazard.example/hazard_desk`), described as "Hand off to the <label>
   network." (`link_labels`).
2. The model calls it with `{request: "..."}`. `argsToText` turns that into
   `requestText` (the full string).
3. Budget checks run first: per visitor message, at most **4 partner calls, 1 per
   partner network, 24 agent calls, 90 s** (model time; dialog time excluded), nesting
   at most 5 deep.
4. Consent: `ctx.requestConsent({kind: "network", peerLabel, peerOrigin: host,
   requestText, est})` → `engine.requestConsent` → `engine.onConsent(info)`.
5. Only after "allow": fetch the peer's manifest, network file and `links.json` (with
   `credentials: "omit"`), and load its bridge page in a hidden iframe if it has
   `actions`.
6. The peer's front agent runs **in the caller's browser**, on the **caller's router and
   key**, with the caller's model and step limit, and with only `requestText` as input:
   no chat history (`chat_filter: MINIMAL`) and only the sly_data fields the calling
   agent's `allow.to_downstream` names (none by default).
7. The peer's agents can call only the bridge actions the peer shares with this page's
   origin (`callerOrigins`). A read runs in a hidden frame on the peer's origin; its
   arguments travel by `postMessage`/`MessageChannel` (`action-transport.js`). A write
   opens the peer's own window.
8. The answer comes back as text (`{"cruse":1,"text":...}`), plus only the sly_data
   fields the peer front agent's `allow.to_upstream` sends and the calling agent's
   `allow.from_downstream` accepts. Those fields join the caller's sly_data, never the
   model's text.

### What each party actually sees

This matters for the privacy model and differs from the prompt's mental model.

| Party | Sees |
|---|---|
| Peer **publisher's server** | Requests for its public files (with `Origin`, IP, User-Agent; no cookies, no `Authorization`), the bridge page load, and whatever the peer's own bridge code sends to its own backend, for example `GET /api/alerts?cell=...`. It **never receives `requestText` directly**. |
| Peer's **agent instructions** | Run inside the visitor's browser and the visitor's model context. They read `requestText` and can steer what the model puts into the peer's bridge action arguments. So whatever is in the sentence can reach the peer's server through those arguments. |
| **Model provider** (BYOK router or our demo proxy) | Everything in every agent's context: hub instructions, tool results, the disclosure sentences, peer instructions and peer tool results. |
| Peer's other partners | Only through another consent card, checked against the peer's own `allowed_peers`. |

Conclusion: the sentence is the unit of disclosure. A peer can never learn more than the
sentence plus its own public-file request metadata, because the peer's agents have
nothing else in context. That still holds for a malicious peer, as long as the hub never
lets the model send a different sentence (section 5).

## 5. Showing and enforcing the exact outgoing sentence

**Hook found: `engine.onConsent`.** The template `site.js` already wraps it
(`AssistantMount.consent`). The runtime passes `info = {kind, peerLabel, peerOrigin,
requestText, est}` and `info.requestText` is the **full** request. Only the default card
in `ui.js` truncates it: `info.requestText.slice(0, 140)`.

So no runtime edit and no separate "disclosure preview" action is needed for display. The
hub's `site.js` will replace `engine.onConsent` with its own card that:

1. maps `peerOrigin` (a host, no scheme or path) to a known desk from the hub's registry,
   and declines anything unknown;
2. shows the full `requestText`, the destination origin, the fields it reveals and the
   precision (from `planDisclosure`), and Allow / Decline;
3. **auto-declines** when `requestText` is not byte-identical to a sentence the hub's
   own `planDisclosure` produced for that destination in this turn. The model therefore
   cannot widen a disclosure: any edited or extended sentence is refused and the model
   receives `The user declined to contact <host>.`;
4. records a consent receipt for every decision, including auto-declines;
5. **never returns `"always"`.** `engine.requestConsent` caches `"always"` per origin and
   then skips `onConsent` for the rest of the page's life, which would bypass check 3.

Things the hook does not give us:

- `info` has the host only, not the full network URL. Fine, since each desk is its own
  origin.
- When `onConsent` is not set (headless or Node tests), the runtime **allows by default**
  (`engine.requestConsent`). The leak test must install the hub's wrapper.
- MCP calls use the same hook (`kind: "mcp"`); the wrapper declines them, since Lantern
  uses no MCP.
- Nested hops (a peer calling its own partner) also come through this hook. Unknown
  destinations are auto-declined, which covers the "malicious peer asks for more" case.

## 6. Getting structured facts back (facts from code)

A peer's answer reaches the hub model as model-written text. To keep "facts from code",
the plan must not be built from that text. The runtime has a channel for this:

- The desk's bridge read (for example `get_active_alerts`) returns its structured result
  in `sly_data` with `slyData.writes: ["hazard_facts"]`.
- The desk's front agent has `allow.to_upstream.sly_data: ["hazard_facts"]`.
- The hub agent that calls the desk has `allow.from_downstream.sly_data: ["hazard_facts"]`.
- The hub's `compose_plan` action declares `slyData.reads: ["hazard_facts",
  "shelter_facts", "care_facts"]`, validates the structures as untrusted input with
  `core`, and builds the Plan JSON. The model never sees those structures; it only sees a
  short summary that `compose_plan` returns.

Downstream (hub to peer) stays deny-by-default: no `to_downstream` field is named. The
conformance check (N11) accepts named fields and fails only `true` or `"*"`.

**Not yet verified:** that a bridge action's `sly_data` write survives the
`action-transport.js` boundary into the peer network's sly_data, and that the hub's
per-turn `ctx.slyData` object is shared between the calling agent and the agent that
calls `compose_plan`. Code reading suggests both (`runtime/README.md` says "Across a
bridge, the partner's own definition decides again"; `runAgent` copies `ctx` shallowly).
This is the first thing to test in Phase 2.

## 7. Settings panel and inference

- The ⚙ AI model settings panel is the runtime's own (`ui.js`), mounted in the
  `data-ns-slot="settings"` child of `#agent-app`. It supports pasting a key, **Connect
  with Otari** and **Connect with OpenRouter** (OAuth PKCE; https or localhost only), and
  other providers under Advanced. It auto-detects Otari keys (`otk_`, EU `otk_v1_eu_`).
- Keys live in origin-scoped `localStorage`. On `localhost`, `127.0.0.1` and `[::1]` the
  runtime also writes them to a cookie readable by every local port for 180 days. Local
  multi-site testing must use separate host names and a low-limit key.
- Router selection (`engine.js`, `selectTopRouter`): with a real key, the chat uses
  `byok_router`; without a key, `base_url`. A peer always runs on the caller's router
  (`selectPeerRouter`); its own `llm_router` is ignored.

### Publisher-funded inference

Set in the manifest:

```json
"llm_router": {
  "base_url": "https://<our proxy>/v1",
  "publisher_funded": true,
  "mock": false,
  "byok_router": "https://api.otari.ai/api/v1"
}
```

- The runtime calls `base_url` with **no key and no `Authorization` header**. The panel
  says the site pays. A visitor who adds a key moves to `byok_router`; their key is never
  sent to `base_url`. `byok_router` must differ from `base_url` (the build refuses
  equal values).
- The proxy must accept `POST <base_url>/chat/completions` (OpenAI format, `stream: true`,
  `tools` present), add the server key, stream the reply back unchanged, answer CORS
  preflight, send `Access-Control-Allow-Origin` on errors too, set `max_tokens` itself
  (the runtime sends none) and cap request size, and allow only the models in our
  network files.
- On a limit, reply e.g. `429` with `Content-Type: text/plain`. The runtime shows that
  text to the visitor as written (`llm.js`).
- **Partner networks the hub calls also run on `base_url`,** so the publisher pays for
  the desks' model calls too.
- The conformance check accepts a `base_url` that is a path on the site, such as
  `/api/llm` (M4 PASS), and gives a site that pays for its model no key at first.

### Deterministic mode (no model)

The runtime has a `browser://mock` router (`llm.js`, `browserMockCompletion`) that calls
each tool once with the raw request, then echoes tool output. It is not a usable product
mode. Lantern's mode 3 will therefore be hub page code that calls `core` directly and
renders template text from the Plan JSON. For desk data in mode 3 there are two options
to prototype in Phase 4:

- (a) call each desk's public data endpoint directly (`/api/alerts`,
  `data/shelters.json`) after the same hub consent card. Simple, but outside the agent
  protocol;
- (b) import the runtime's exported `registerRemoteActions` (`action-transport.js`) from
  hub code and call the desks' bridge reads without a model. Stays inside the bridge and
  its `callerOrigins` checks; wraps the runtime without editing it.

## 8. What the hub needs to call three peers

Per desk, on the **desk** side:

- manifest, network file, `links.json` with CORS; `bridge/action-bridge.html` (built);
  `bridge/bridge-actions.js` sharing its reads with `effect: "read"`,
  `availability: "bridge"`, `callerOrigins: [<hub origin>]` (or `"*"`, see open
  questions); those names in its own `actions.agentTools` and in its front agent's
  `tools` as `website_<name>`;
- a front agent whose first sentence names what the desk offers (that is roughly all a
  caller learns about it);
- a page that mounts the runtime chat (needed for conformance P1, see section 9).

On the **hub** side:

- each desk's exact origin in `allowed_peers`, `peer_policy.mode: "closed"`;
- each desk's network URL in the `tools` of the agent that calls it, with a
  `link_labels` entry;
- `{partner_rules}` from the template in that agent's instructions;
- CSP `connect-src` and `frame-src` for each desk origin;
- the `onConsent` wrapper (section 5).

Locally, sites need distinct host names so the key cookie does not leak. Only three
loopback names exist (`127.0.0.1`, `localhost`, `[::1]`); for four or more local sites we
need extra names such as `127.0.0.2` (Windows routes all of 127/8 to loopback) or
`*.localhost`. To verify in Phase 2.

`serve_site.mjs` is static only and logs the path without the query string. Local
Vercel-like dev with `api/` functions needs our own small dev server in `tools/`.

## 9. Conformance check implications

`conformance/check_site.mjs` checks each site's files **and opens its page in Chrome**:

- P1 `page.runs`: the page must run the published network on a model, with a message box
  the check can find (reference layout, or `data-agent-check` marks). **Every site,
  desks included, needs a page with the runtime chat**, not only the hub.
- P3 `page.grounded`: an agent must call a site action (or MCP) the page offers.
- P4 `page.asks`: each `irreversible` action must ask first. The check calls actions
  with made-up values, including irreversible ones, so actions must be safe to call with
  junk input.
- P5 `page.partner`: the page asks before contacting a partner.
- P6 `page.key`: the visitor key goes only to the router; no key in page scripts.
- F1 `files.secrets`: no key formats in public files.
- One real model request per site if a `CONFORMANCE_OTARI_API_KEY` is set (optional).
- The page check has a 2-minute turn wait; judging happens **after 11 Jan 2027**, so the
  demo proxy and its budget must still be alive then.

## 10. Where the prompt and the repo differ

| Prompt assumption | Repo reality | What we do |
|---|---|---|
| "Run the official validation script once it appears" | It exists: `conformance/check_site.mjs`. | Run it on every site from Phase 2 on, in CI with `--local-site --scripted-only`. |
| Effects make the runtime "show confirmations where needed" | Only `irreversible` asks. `write` runs with no dialog. | Mark anything that leaves the vault or the device as `irreversible`. |
| The consent card shows the exact sentence | Default card shows the first 140 characters; the hook gets the full text. | Hub replaces `onConsent` (section 5). Keep sentences ≤ 140 characters anyway, so other callers' default cards show them whole. |
| "Each peer received only its approved sentence" | The peer's server never receives the sentence; the peer's agents see it inside the visitor's model context. | The leak test checks four channels: peer HTTP requests, bridge action arguments, model requests made while a peer network runs, and the consent log. |
| sly_data: "we name none" | Downstream: none. Upstream named fields are the only way to return structured facts without passing them through model text. | Proposed: named upstream fields only (section 6). Needs your OK. |
| Hub network: coordinator → 3 scouts → peers, plus plan_writer | Limits per visitor message: 24 agent calls, 4 partner calls (1 per partner), 90 s of model time. Each extra agent hop adds at least one model call. Guesthouse measurements: one booking took 21–35 s on `qwen3.8-flash`. | See open question 3. |
| Peers "callable from other origins" and "shared reads for the hub's origin only" | `callerOrigins` is checked against the page the visitor is on. Hub-only means other people's hubs (and the conformance tool's partner view) get no live reads from our desks. | See open question 4. |
| "Use a Vercel Marketplace Redis such as Upstash" | Confirmed; Vercel KV is discontinued. Upstash free: 500K commands/month. | As planned. |
| Cron-driven feed refresh | Hobby cron runs at most once per day. | On-demand fetch with CDN `s-maxage` + `stale-while-revalidate`. Daily cron only for the WMO register snapshot. |
| `desk-template` is "the product we sell later" | Vercel Hobby forbids commercial use. | Fine for the hackathon. Pro or another host when selling. |
| CAP verification against WMO register records | Register is partly stale (dead NWS URL, empty IMD feed); some CAP senders are free text (`IMD-Dehradun`). | Verify by the feed URL the alert came from, show sender as written, and report "registered feed unreachable" separately. |

## 11. Other gotchas

- **One call per partner per visitor message.** The hazard desk must answer alerts and
  flood outlook in a single call; its front agent calls both bridge reads.
- **Partner calls run in sequence.** The model writes all calls in a reply before the
  first runs, and calls run one at a time, so one reply cannot use another's result.
- **A partner that never answers hangs the chat** (no timeout on partner files,
  `remote.js`). Keep desk files static and fast.
- **Calls back:** a peer listing the hub can produce an extra card for the hub itself.
  Desks will not list the hub.
- **Model names:** if the router publishes `/models` and the model is not listed, the
  chat refuses it. The demo proxy should implement `GET /models` with the allowlist, or
  not implement it at all.
- **`alibaba/qwen3-14b` and `qwen3-30b-a3b` fail on hosted Otari** with no `max_tokens`.
  Use `alibaba/qwen3.8-flash`. Our proxy sets `max_tokens`, which also avoids this.
- **Otari base URL must end in `/api/v1`.** Plain `/v1` returns 404, which the browser
  reports as CORS.
- **Runtime upgrades:** a desk built with toolbox agents can be called only by sites
  with the current runtime. All Lantern sites vendor the same runtime copy.
- **Local key cookie:** on loopback hosts any local page can read saved keys. Use a key
  with a low limit; delete the setup after testing.
- **Hobby pause risk:** exceeding a Hobby allotment pauses the team for ~30 days. Cache
  `/api/alerts` hard and cap the proxy below the allotments.
- **Windows:** the skill's shell commands use `cp -R` and `rm -rf`. Our `tools/` scripts
  will use Node `fs.cpSync` so they run on Windows, macOS and Linux.

## 12. Open questions for you

Answered on 2026-12-18; see `docs/DECISIONS.md`. Kept here for the record.

1. **Demo region.** Needed for `config/region.json` (see the end of the Phase 0 report).
2. **Upstream sly_data** for structured desk facts (section 6). OK to name fields such as
   `hazard_facts`, `shelter_facts`, `care_facts` in `to_upstream`/`from_downstream`,
   while keeping `to_downstream` empty?
3. **Hub agent layout under the 90 s / 24-call limits.** Options:
   - (a) as in the prompt: coordinator → `risk_reader`, `shelter_scout`, `care_scout`
     (each one peer) → `plan_writer`. Roughly 16–22 model calls per full scenario; likely
     over 90 s on one message, so the scenario would span two or three visitor messages.
   - (b) coordinator calls the three desks directly, `plan_writer` turns the Plan JSON
     into words. Roughly 10–12 model calls; may fit one message. Still two agents, which
     the spec's interoperability check asks for.
   I recommend (b), keeping the scout names out unless you want them for the story.
4. **Desk `callerOrigins`.** Hazard, shelter and care reads return public data for a
   coarse area. Hub-only (as the prompt says) or `"*"` so any hub, including other
   teams', can use our desks? I recommend `"*"` for the public reads, since "anyone can
   publish a desk" works best when anyone can also call one.
5. **Effects for hub actions.** I propose `read` for `get_disclosure_view`; `write` for
   `compose_plan`, `save_plan` and `record_consent_receipt` (stay in this browser,
   undoable); `irreversible` for `export_plan_pack` (household data leaves the vault into
   a file). OK?

## 13. Findings from the gate review (18 Dec 2026)

These two findings come from reading the vendored runtime (`runtime/`, a copy of
`agentic-web/skills/agentify-website/runtime`, checked identical). Neither has its own reproduction
test yet. A draft issue for the challenge repository is in `docs/ISSUE-DRAFT-challenge-runtime.md`.

### 13.1 The key cookie is sent to every localhost port

- **Where.** `runtime/byok.js`, lines 3 to 6 and 109 to 112. On the loopback hosts `localhost`,
  `127.0.0.1` and `::1`, the runtime mirrors the saved BYOK profiles, including the key, to the
  cookie `nsweb_byok_profiles_v1`, for 180 days. The runtime's own comment says not to enable
  mirroring for non-local hosts, because "cookies are sent to the serving host on every request".
- **Why it matters.** A cookie is scoped to a host name, not to a port. Every `localhost` port gets
  it. A key saved on the hub page at `localhost:8794` would reach the three desks at
  `localhost:8790`, `8792` and `8793`, and any bridge frame they serve.
- **Lantern's workaround.** The hub runs at `127.0.0.1` and the desks at `localhost`
  (`config/environments/local.json`). A cookie for one host name is not sent to the other.
  Deployed, every site is on its own `*.vercel.app` host, and the runtime mirrors nothing on
  non-loopback hosts, so this does not arise there.
- **Limit.** The workaround depends on the two host names staying different. It was not measured
  in a browser on its own.
- **Suggested fix for the runtime.** Store the key in `localStorage` only, or mirror to a cookie only
  when the host is the one the visitor set up. A warning in the settings panel would also help.

### 13.2 The consent card cuts the request at 140 characters

- **Where.** `runtime/ui.js`, line 978: `info.requestText.slice(0, 140)`. The card shows the first
  140 characters of the text that will be sent. A longer request is cut without a sign.
- **Why it matters.** The visitor approves a sentence they cannot read in full. The request the
  partner receives is the whole sentence, so what the card shows and what is sent can differ.
- **Lantern's workaround.** Lantern replaces `engine.onConsent` with its own gate
  (`packages/core/src/consent.js`), so the runtime's card is not shown in the hub. The hub's card
  (`sites/hub/hub-card.js`) shows the whole sentence, the desk, what it receives, and what stays on
  the device. The hub's partner rules still tell the model to keep requests short. Other Lantern
  sites that use the runtime's default card have this problem.
- **Suggested fix for the runtime.** Show the whole text, wrapped, or a "show more" control. Do not
  cut it silently.