# Lantern

A household crisis guide assembled in the visitor's browser from independent agent
"desks", for the Open Agentic Web Challenge. Official alerts are always the source of
truth; Lantern supports official warnings and never replaces them.

Status: Phase 0 (recon). See `docs/RECON.md`, `docs/feeds-cors.md` and `docs/DEPLOY.md`.

The challenge repo is expected next to this folder at `../agentic-web`.

## Tools

- `node tools/probe-cors.mjs [--json out.json]`: re-check cross-origin readability of the
  hazard feeds (needs Node 22+ and Chrome).
