# Desk template: Riverside Residents Association (DEMO)

This is a complete community desk, built from `sites/shelter-desk` as PUBLISHING.md describes. It
serves one demo organisation: the Riverside Residents Association, in Chennai. Its shelter records are
fictional and labelled `DEMO DATA`. Nothing here is a real shelter or a real warning.

The desk has the same rules as every Lantern desk. It takes only the approved request sentence, it
sends only `shelter_facts` upstream, and its writes run on its own page after the visitor confirms.

## What is in this folder

| Path | What it is |
|---|---|
| `data/shelters.json` | the demo organisation's four fictional shelters, in one Chennai area |
| `desk_template.hocon` | the network source. `desk_template.network.json` is built from it |
| `config/orgs.json` | the organisations that get a printable poster, with their contacts (DEMO) |
| `tools/make-poster.mjs` | the poster tool: one printable page per organisation, with a QR code |
| `test/` | the desk's tests and the poster tests |

## Check it (about a minute)

From the repository root:

```powershell
node tools/vendor.mjs
node ../agentic-web/skills/agentify-website/scripts/build_network.mjs sites/desk-template/desk_template.hocon --manifest sites/desk-template/agent-manifest.json --runtime sites/desk-template/runtime
node tools/validate-shelters.mjs --desk sites/desk-template
node tools/check-desk-privacy.mjs
node --test "sites/desk-template/test/*.test.mjs"
npm run poster
```

`npm run poster` writes `dist/posters/demo-riverside-residents.html`. Open it in any browser to print.

## Make it real

1. Replace `data/shelters.json` with the organisation's verified records. Set `source` to `community`,
   and remove the `DEMO DATA` labels only for records you have checked. See PUBLISHING.md, step 2.
2. Replace `config/orgs.json` with the organisation's own details. Set `deskUrl` to the deployed https
   address of this desk. Posters are printed with that address.
3. Change the brand and the publisher name in `agent-manifest.json`, `desk_template.hocon` and
   `data/shelters.json` so that they name the organisation, and keep `DEMO DATA` wherever the data is still fictional.
4. Deploy the folder as its own Vercel project (docs/DEPLOY.md, with this folder as the Root
   Directory). `.vercelignore` keeps `config/`, `tools/` and `test/` out of the published site.

This desk is not in `config/registry.json`, so the hub does not call it. To make the hub call it, add
an entry to the registry, and update the hub's network. That is a decision for the owner.
