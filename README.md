# Lantern

A household crisis guide assembled in the visitor's browser from independent agent
"desks", for the Open Agentic Web Challenge. Official alerts are always the source of
truth; Lantern supports official warnings and never replaces them.

Status: Phase 1 (core package) done. See `docs/RECON.md`, `docs/DECISIONS.md`,
`docs/feeds-cors.md` and `docs/DEPLOY.md`.

The challenge repo is expected next to this folder at `../agentic-web`.

## Run

```shell
npm install          # dev dependency only: typescript, for the type check
npm test             # core tests (node:test)
npm run typecheck    # tsc --checkJs on packages/core
npm run gate         # the full validation gate (see below)
```

## Layout

- `packages/core/`: pure domain logic, see its README.
- `config/regions.json`: global sources, CAP feeds by bounding box, showcase presets.
- `tools/gate.mjs`: the validation gate. Type check, core tests, config check, and for
  every site: `build_network --check`, `check_partner` and the official
  `conformance/check_site.mjs`. `--site <dir>` checks any other site folder.
- `tools/probe-cors.mjs`: re-checks cross-origin readability of the hazard feeds.
