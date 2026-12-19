# Publish your own desk in five minutes

A desk is a static agent site with one small serverless API. Lantern's hub finds it through
`config/registry.json`, so adding a desk needs no code change to the hub.

Use `sites/desk-template` as the template. It is a complete community desk for one demo organisation, built
from `sites/shelter-desk`: data, reads, writes, a poster and tests. Read its `README.md` first.

**Check your data in the browser:** open `tools/validator/index.html` (serve the lantern folder over
http first, for example `python -m http.server 8080` in the lantern folder, then open
`http://localhost:8080/tools/validator/`). Paste a `shelters.json` or `care.json` file. Each problem is
shown as a sentence that names the record and the field. Nothing you paste leaves the page. The
command-line checks in steps 2 and 4 give the same answers.

**Make a poster with a QR code:** list your organisation in `sites/desk-template/config/orgs.json` (see the
`note` in that file), then run `npm run poster`. The poster is written to `dist/posters/<id>.html` and prints
from any browser. The code points at the desk's address: the registry origin, or `deskUrl` when the desk is not
in the registry. Set `deskUrl` to the deployed https address before you print real posters.

## 1. Copy the template (1 minute)

```shell
cp -r sites/shelter-desk sites/my-desk
```

Then rename three things, in `agent-manifest.json`, `*.hocon` and `package.json`: the brand, the
network name (for example `my_desk`) and the front agent name (for example `my_desk_assistant`).
Keep the network name in the manifest and the `.hocon` file the same.

## 2. Write your records (2 minutes)

Edit `data/shelters.json` (or `data/care.json` for a care desk):

- `areas`: the boxes your desk covers, `[south, west, north, east]` in degrees. Use the same
  boxes in `config/registry.json`, under your desk's `regions`.
- one record per place. Every field is in the schema at `data/*.schema.json`. Use `null` for a
  value you do not know. Never guess a capacity, a power supply or a wheelchair access.
- `source`: `"community"` for records you verified, `"demo"` for fictional records. A demo record
  must start its name with `DEMO DATA:`, and its publisher must say `DEMO DATA`.
- `lastUpdated`: the date you last checked the record. Older records are shown as stale.

Check the file:

```shell
node tools/validate-shelters.mjs --desk sites/my-desk     # shelter desks
node tools/validate-care.mjs --desk sites/my-desk         # care desks
```

The validator checks the schema, the core record rules, that each place is inside an area, that
the areas match the registry, and the DEMO label.

## 3. Register it (1 minute)

Add one entry to `config/registry.json`:

```json
{
  "id": "my-desk",
  "role": "shelter",
  "name": "My Shelter Desk",
  "network": "my_desk",
  "folder": "sites/my-desk",
  "origin": "https://my-desk.example.org",
  "status": "live",
  "global": false,
  "regions": [{ "id": "my-town", "name": "My Town", "bbox": [50.9, 6.8, 51.1, 7.1] }]
}
```

`global: true` means the desk answers any point, for example through a live fallback. `status` is
`demo` until the records are real.

Then check the registry:

```shell
node tools/validate-registry.mjs
```

## 4. Build and check (1 minute)

Build the network from its source (the challenge repo `agentic-web` must sit next to this one):

```shell
node ../agentic-web/skills/agentify-website/scripts/build_network.mjs sites/my-desk/my_desk.hocon --manifest sites/my-desk/agent-manifest.json --runtime sites/my-desk/runtime
```

Copy the shared code and runtime into the desk, then run the whole gate:

```shell
node tools/vendor.mjs
npm run gate
```

The gate runs the desk's tests, the privacy check (`tools/check-desk-privacy.mjs`, which confirms
your desk accepts no inbound `sly_data`), `check_partner` and the official `check_site`.

## 5. Deploy

Deploy the desk as its own Vercel project, as `docs/DEPLOY.md` describes. A desk the hub calls needs its
origin in `config/environments/production.json` and an entry in `config/registry.json`. The registry origin
is written from that file, so do not type a production address there.

## Rules that stay the same for every desk

- Accept only the request text, the approved disclosure sentence. No `allow.from_downstream`,
  no `allow.to_downstream`. The privacy check fails a desk that does either.
- Reads are public, `callerOrigins: ["*"]`. A write is `irreversible` and runs on the desk's own
  page, after the visitor confirms. Writes are not shared over the bridge.
- Say what you do not know. An unknown value is never shown as yes or no.
- Keep personal details out of your data and your logs.
