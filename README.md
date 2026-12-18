# Lantern

A household crisis guide assembled in the visitor's browser from independent agent
"desks", for the Open Agentic Web Challenge. Official alerts are always the source of
truth; Lantern supports official warnings and never replaces them.

Status: Phases 0 to 3 done (hazard, shelter and care desks, registry). The feature freeze is in
force (`docs/DECISIONS.md`). Built since the freeze: drill mode, translated plan text (en, de, es,
ta, hi), the printable plan and offline pack, posters with QR codes, and a browser validator for
community desk files. Phase 4 (hub) is next. See `docs/ARCHITECTURE.md`, `docs/RECON.md`,
`docs/AFTER-JAN-11.md`, `docs/feeds-cors.md` and `docs/DEPLOY.md`.

The challenge repo is expected next to this folder at `../agentic-web`.

## Run

```shell
npm install          # dev dependencies: typescript, ajv, qrcode, jsqr
npm test             # core, desk and tools tests (node:test)
npm run typecheck    # tsc --checkJs on packages/core
npm run gate         # the full validation gate (see below)
npm run poster       # one printable poster per organisation in config/orgs.json (dist/posters/)
npm run demo:dates   # refresh the DEMO record dates (build time, before judging)
```

The browser validator for community desk files is `tools/validator/index.html`. Serve this folder
over http to open it (see PUBLISHING.md).

## Layout

- `packages/core/`: pure domain logic, see its README.
- `config/regions.json`: global sources, CAP feeds by bounding box, showcase presets.
- `tools/gate.mjs`: the validation gate. Type check, core tests, config check, and for
  every site: `build_network --check`, `check_partner` and the official
  `conformance/check_site.mjs`. `--site <dir>` checks any other site folder.
- `tools/probe-cors.mjs`: re-checks cross-origin readability of the hazard feeds.
- `sites/hazard-desk/`: the hazard desk, a static agent site with one serverless feed
  (`api/alerts.js`). `lib/`, `runtime/` and `data/` are copies made by `tools/vendor.mjs`;
  never edit them. The gate checks that they match their source.
- `tools/snapshot-wmo.mjs`: refreshes `data/wmo-register.rss.xml`, the register the hub
  verifies against. Run it daily (`npm run snapshot:wmo`).
- `tests/runtime/hazard_facts_check.mjs`: headless Chrome check that `hazard_facts` crosses
  the bridge only through `allow.from_downstream` (`npm run test:runtime`). It needs the
  challenge repo at `../agentic-web`.
