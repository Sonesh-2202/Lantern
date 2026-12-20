# Landing page contract (version 1)

The landing page is a separate static page. It links into the hub and reads the demo model's
state. This file is the contract between the two. The landing page itself is not in this
repository. Every value here was checked against the hub in headless Chrome
(`tests/hub/drill_start_check.mjs`), except where marked "not checked".

Placeholders: `HUB_ORIGIN` is where the hub is deployed, for example `https://hub.example`. Locally it
is `http://127.0.0.1:8794`, started by `npm run serve` for `sites/hub`.

## 1. Links

| Link | URL | What happens |
|---|---|---|
| Hub | `HUB_ORIGIN/` | The hub page. Nothing starts until the visitor acts. |
| One-click drill | `HUB_ORIGIN/?drill=flood&start=1` | Starts the flood drill by itself. |
| One-click drill | `HUB_ORIGIN/?drill=cyclone&start=1` | Starts the cyclone drill by itself. |

Rules for the links:

- `drill` takes `cyclone` or `flood`. `start=1` starts the drill once the page has loaded. Any other
  value is ignored, and the page loads with no drill.
- Do not put a key, router, model or any household value in a link. The runtime ignores a `key`,
  `router` or `model` parameter, and warns in the console.
- The drill uses a fictional sample household, and only DRILL and DEMO records. No live alert is read.

## 2. What the drill link does (in order)

1. The page reads `drill` and `start`, and sets the drill scenario. The situation text is the
   scenario's text from `packages/core/src/drill.js` (`drillSituation`):
   - `flood`: "Flood drill: water is rising in our street and we may have to leave."
   - `cyclone`: "Cyclone drill: strong winds and storm surge are coming and the power is out."
2. The page makes the plan without a model. It calls each desk the triage needs, in this order:
   - flood: hazard, then shelter (the sensor desk waits and is not connected yet);
   - cyclone: hazard, then shelter, then care.
3. Before each desk call the page shows one consent card with the exact sentence to be sent, what
   the desk receives, and what stays on the device. The visitor presses **Allow once** or **Decline**.
   The drill does not run without these answers. The landing page must say so.
4. The plan appears in `#plan`, with the plan title on line 1 and `DRILL: practice only, not a real emergency.` on line 2.

Checked: flood asks 2 cards, cyclone asks 3, and both plans carry the DRILL marker.

## 3. Demo model status

`GET HUB_ORIGIN/api/llm/status` answers JSON, with `Cache-Control: no-store` and
`Access-Control-Allow-Origin: *`. It holds no secret.

```json
{ "state": "live", "mode": "demo_proxy", "reason": "The demo model is answering.", "model": "alibaba/qwen3.8-flash" }
```

| `state` | API `mode` | Display `mode` (`describeMode`) | Show the visitor (`describeMode` in `packages/core/src/mode.js`) |
|---|---|---|---|
| `live` | `demo_proxy` | `demo_proxy` | "Demo model on: Otari, through the Lantern proxy." |
| `disabled` | `deterministic` | `deterministic` | "Plans are built by rules, with no model call." (plus reason) |
| `expired` | `deterministic` | `deterministic` | The same wording as `disabled`. |
| `budget_refused` | `deterministic` | `deterministic` | The same wording as `disabled`. |
| `unavailable` | `deterministic` | `unavailable` | "The demo model is not reachable right now. Plans are built by rules, with no model call." (plus reason) |
| `unreachable` (client-only) | — | `unavailable` | Same wording as `unavailable`. |

Deterministic mode is complete. It is a full plan, not a reduced one. The hub appends `reason` from
`/api/llm/status` when present; landing pages may display their own plain copy for known states.

`POST HUB_ORIGIN/api/llm/chat/completions` rejects cross-origin `Origin` (when present and not
matching `Host`) and non-`application/json` `Content-Type` (when present), streams SSE
(`text/event-stream`) when `stream: true`, and returns `503` degraded refusals as
`text/plain; charset=utf-8` so the runtime displays them cleanly.

## 4. The 60-second tour

The tour is content the landing page owns. Its data shape is fixed here, so the page can change its
copy without a code change in the hub.

```json
{
  "version": 1,
  "durationSeconds": 60,
  "steps": [
    { "id": "what", "seconds": 8, "title": "Official alerts first", "text": "Lantern supports official warnings. It never replaces them.", "action": null },
    { "id": "privacy", "seconds": 10, "title": "Your household stays here", "text": "Each desk is asked only after you allow the exact request, shown in full.", "action": null },
    { "id": "drill", "seconds": 12, "title": "Try a drill", "text": "A practice run with no live alert. Its plan is marked DRILL.", "action": { "type": "drill", "scenario": "flood", "url": "HUB_ORIGIN/?drill=flood&start=1" } },
    { "id": "cards", "seconds": 15, "title": "You decide each call", "text": "Each card shows the sentence, what the desk receives, and what stays on this device.", "action": null },
    { "id": "keep", "seconds": 10, "title": "Keep the plan", "text": "Save it as a printable page or a file. The check-in message is one you send yourself.", "action": null },
    { "id": "model", "seconds": 5, "title": "No model needed", "text": "If the demo model is off, the plan is still built, by rules.", "action": null }
  ]
}
```

Rules for `tour.json`:

- `version` must be `1`. The sum of `seconds` must be at most `60`. At most 6 steps.
- `text` is at most 240 characters. It must not say that a drill or a demo record is a real warning.
- `action` is `null`, or `{ "type": "drill", "scenario": "cyclone" | "flood", "url": ... }`, where
  `url` is one of the two drill links in section 1.
- Name the desks in the words the page shows: Lantern Hazard Desk, Lantern Shelter Desk, Lantern Care Desk.

## 5. Privacy and labels

- The landing page sends no household data and no plan text to any analytics service.
- A drill plan keeps `DRILL DATA` in English in every language (`plan.drillIncluded`, `src.badge.drill`, `step.prefix.drill`). Currently `drill.banner` and `pack.drill` translate `DRILL:` (`ÜBUNG:`, `SIMULACRO:`, `பயிற்சி:`, `अभ्यास:`); keeping English `DRILL` in those banners is tracked in `docs/AFTER-JAN-11.md`. The page may translate the rest.
- Records are labelled DEMO DATA. A plan that uses them says so, and the landing page must not
  hide the label.
- Consent decisions are made in the hub. The landing page must not pre-check or auto-answer a card.

## 6. States the landing page must handle

| Situation | What to show |
|---|---|
| The hub does not answer | "The hub is not reachable right now." Keep the drill link; it will work once the hub is back. |
| The model state is not `live` | The status line from section 3. The drill still works. |
| The visitor declines a card | The plan says which desk was not checked. Do not show it as "no danger". |

## 7. Versioning

A change to a field name, a URL, or a state name needs a new version number here, and a matching
change in the hub. Both files must be updated in the same commit.
