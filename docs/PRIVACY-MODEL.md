# Privacy Model

Canonical privacy and threat model for Lantern (updated 2026-12-20).

## 1. Core Guarantees

1. **Household data stays in a browser-local vault.** `packages/core/src/hub.js` (`createVault`) stores the validated household profile inside a closure and returns cloned copies (`structuredClone`) from `householdForPlan()` and `householdForExport()`. Neither `window.lanternHub` nor any tool result returned to the model exposes raw household records, contacts, or precise coordinates.
2. **Exact-sentence consent gate.** Every outbound desk call passes through `packages/core/src/consent.js` (`createConsentGate`) wired to `engine.onConsent`.
   - Each sentence is generated deterministically by `planDisclosure()` (`packages/core/src/disclosure.js`), is single-use, expires after 10 minutes, and is matched byte-for-byte (after surrounding trim).
   - Unknown origins, `kind !== "network"` (e.g. MCP), modified sentences, and budget-exceeded calls are auto-declined without asking the visitor.
   - `"always"` is never returned to the runtime; `"always"` answers from the card are recorded and enforced as allow-once.
   - In-flight consent cards count toward `firstPlanDeskCalls` and `deskCalls` so concurrent calls cannot bypass turn budgets.
3. **Minimal field disclosure.** `POLICY` in `packages/core/src/disclosure.js` defines the exact allowlist per capability:
   - `hazard_check`: `area_cell` (geohash-5, ~5 km) only (`preciseGrantable` omitted/falsy).
   - `sensor_read`: `area_cell` (geohash-5) only (`preciseGrantable` omitted/falsy).
   - `shelter_match`: `area_cell`, `party_size`, `access_need`, `medical_power`, `refrigerated_medication`, `pets`. `vehicle` is withheld because the endpoint does not use it (`preciseGrantable` omitted/falsy).
   - `shelter_hold`: `shelter_id`, `party_size`, `access_need`, `medical_power`, `refrigerated_medication`, `pets` (`preciseGrantable` omitted/falsy).
   - `field_report`: `report_type`, `subject_id`, `report_cell` (geohash-6, ~1 km) (`preciseGrantable` omitted/falsy).
   - `care_find`: `care_kinds`, `area_cell`, `medical_power`. `preciseGrantable: true` (only with an explicit per-origin grant).
   - `resilience_info`: `[]`.
   - An independent policy oracle test in `packages/core/test/privacy.test.mjs` pins every list and grantability flag.
4. **Model-blind action boundaries.** `sites/hub/site-actions.js` strips raw PII from action responses before returning results to the LLM:
   - `compose_plan` omits `distanceKm`/`localKm` from `planSummary` (which holds `createdAt`, `drill`, `includesDemoData`, `includesDrillData`, `emergencyNumber`, `destination: { id, name } | null`, `warningCodes`, `stepCodes`, `confidence`). Note: `compose_plan` still returns `text: out.text` (`templateText(plan)`), which prints 0.1 km distances rounded from `household.location.precise` (residual trilateration risk noted in section 3).
   - `export_plan_pack` and `prepare_checkin_dispatch` return `{ ok, prepared, ... }` summaries only; raw HTML/JSON packs and `sms:`/`mailto:` links stay inside the browser UI (`#save-pack`).
   - `record_consent_receipt` returns only the receipt count.
5. **Private context (`sly_data`) deny-by-default.** Desks declare zero `allow.to_downstream` and zero `allow.from_downstream` rules (checked by `tools/check-desk-privacy.mjs`). The hub names only upstream structured fact keys (`hazard_facts`, `shelter_facts`, `care_facts`), never downstream private data.
6. **Zero third-party analytics and credential isolation.** No analytics scripts run on the hub or desks. Visitors' BYOK keys go only to the chosen LLM router (`credentials: "omit"` on peer fetches). On local loopback testing, the hub runs on `127.0.0.1` and desks on `localhost` to isolate the vendored runtime's loopback cookie mirror (`runtime/byok.js`, documented in `docs/RECON.md` §13.1).

## 2. What Each Party Sees

| Party | Sees | Never sees |
|---|---|---|
| Desk publisher's server | Public file fetches (`Origin`, IP, UA; no cookies, no `Authorization`), bridge page load, and coarse API params (the hub sends geohash-5 `cell` for hazard/shelter/care reads; desk APIs accept geohash lengths 4–6; `field_report` uses geohash-6; `shelter-actions.js` takes no `cell`) | Visitor's name, contacts, street address, exact coordinates (without grant), chat history, BYOK key |
| Peer agent instructions (run in caller's browser) | The approved disclosure `requestText` sentence | Chat history, vault closure, BYOK key |
| LLM provider (BYOK router or demo proxy) | Hub prompts, tool schemas, approved disclosure sentences, redacted `planSummary`, desk summaries | Vault closure, household labels/contacts/address, exact home coordinates, `export_plan_pack` / `prepare_checkin_dispatch` payloads |
| Demo proxy (`sites/hub/api/llm.js`) | Same-origin `POST /api/llm/chat/completions` JSON (validated, capped, `max_tokens: 1024`), no prompt/key logging | Visitor BYOK keys |

## 3. Residual Risks & Limits

- **Same-origin JavaScript trust boundary:** Any third-party script or browser extension executing on the hub origin can access `localStorage` BYOK keys and page memory. Mitigation: minimal dependencies, `frame-ancestors 'none'` / `X-Frame-Options: DENY` on top-level pages (while keeping `/bridge/*` frameable), CSP on `runtime/sandbox-worker.js`, and strict `Content-Security-Policy` meta tags on standalone HTML plan packs.
- **Unauthenticated demo endpoints:** `sites/hub/api/llm.js` and `sites/shelter-desk/api/shelter-actions.js` reject cross-origin `Origin` headers (when `Origin` is present and does not match `Host`) and non-`application/json` `Content-Type` headers (when `Content-Type` is present), plus per-instance call caps/locks, but allow missing `Origin`/`Content-Type` headers and are not globally authenticated or distributedly rate-limited. Otari's account credit limit is the hard spend cap.
- **Rendered distances in `compose_plan.text`:** Although `planSummary` omits `distanceKm`/`localKm`, `compose_plan` still returns `text: out.text` (`templateText(plan)`), which prints distances rounded to 0.1 km from `household.location.precise`. Coarsening distances in `text` itself is deferred (`docs/AFTER-JAN-11.md`).
- **Loopback cookie mirroring (vendored runtime):** Outside Lantern's control (`runtime/byok.js`, read-only). Mitigated locally by host-name split (`127.0.0.1` vs `localhost`); does not apply on production HTTPS origins.
- **Self-reported desk verification:** `readHazardFacts()` checks `feedUrl`/`id`/`sender` against the bundled WMO register, which a compromised desk could spoof if it supplies a matching registered OID/URL.
- **Unreviewed non-English safety strings:** `de`, `es`, `ta`, and `hi` require native-speaker review before real household use (`docs/AFTER-JAN-11.md`).
