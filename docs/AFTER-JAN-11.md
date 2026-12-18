# After 11 January 2027

The feature freeze is in force (see `docs/DECISIONS.md`). Until the freeze is lifted, only bug
fixes and the planned phases (hub, proxy, template, sensor, hardening) are built. A new idea goes
here instead of into the code.

## Needs native-speaker review

Every non-English value in these four files is safety text. Each one needs native-speaker review, and none has had it yet. Do not show it to a household before that review.

| File | Language | Keys |
|---|---|---|
| `packages/core/src/strings/de.js` | German | 165 |
| `packages/core/src/strings/es.js` | Spanish | 165 |
| `packages/core/src/strings/ta.js` | Tamil | 165 |
| `packages/core/src/strings/hi.js` | Hindi | 165 |

Review in this order, because these carry the safety meaning:

1. The warnings (`warn.*`), the emergency call line (`step.callEmergency`), and the instruction
   wording (`step.follow*`).
2. The go-bag items (`bag.*`) and the travel estimate wording (`travel.*`, `assume.*`).
3. The plan title, section titles, and the confidence wording.
4. The printable pack (`pack.*`), which carries the "may be out of date" notice.

The unsafe-phrase list in `packages/core/src/verify.js` also needs review in each language.
Reviewers may add phrases, but the tests check that every language has its own entries.

## Known limits, for later

- Desk-written flags and unknowns (`shelters.js`, `care.js`, for example "far on foot" and
  "power for medical devices") stay in English inside non-English plans. The desk writes them.
  The fix is to send them as keys, as the route module already does.
- The authority's own alert wording (headline, instruction, event) stays in the language the
  authority wrote it. That is correct for a verbatim warning, but the label around it is translated.
- Check-in messages (`dispatch.js`) and change prompts (`watch.js`) are English. They are not
  plan text, so they were left out of the translation.
- The sensor desk is not built. A flood triage defers its sensor call to make room for the first
  plan's three desk calls (see `docs/ARCHITECTURE.md`, section 3). Any sensor reading is missing
  from the first plan.
- The DRILL banner on the desk page (`?drill=1` in the browser) is not built. The desk API and
  the bridge read do serve drill data. The hub's drill flow comes with the hub in Phase 4.
- The printable page has minimal styling only. The front-end phase restyles it.
- The poster is English only. Its desk URL is the desk's local origin until the desks are deployed.
- Only a fixed set of phrases is blocked by `verify.js`. It is a safety net, not a classifier.

## Parked ideas

- A sensor desk for river gauges.
- Emergency types beyond the current list, for example a cyclone type of its own (drill
  cyclones use `storm` today).
- More languages (for example French or Brazilian Portuguese), each with its own review.
- More drill scenarios (earthquake, heatwave).
- A poster in each plan language.
- Check-in and change-prompt text in the five plan languages.
- A second inference provider. Dropped at the Phase 4 gate (see `docs/DECISIONS.md`); failover stays
  inside Otari.
