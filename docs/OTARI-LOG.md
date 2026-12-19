# Otari log

Every problem hit with Otari, for the submission's "one real problem and an improvement
suggestion". Newest first. No keys, prompts or responses are recorded here.

Status at this gate: no live Otari call has been made. The environment has no `OTARI_API_KEY`
(`.env` does not exist), so the one real-model smoke test (`npm run otari:smoke`) has not run. Each
row below says whether it was reproduced.

| Date | Context | What happened | Workaround | Suggested improvement | Reproduced? |
|---|---|---|---|---|---|
| 18 Dec 2026 | Phase 5 proxy (`sites/hub/api/llm.js`) | The upstream error for an expired key is not documented to us. The proxy can only match the word "expired" in the body, or 401 after the credit date. | Decides "expired" by the configured date first (`OTARI_CREDITS_EXPIRE`), then the body. Never returns the body. | Return a stable error code for expired credit, out of credit (402) and an invalid key (401), so clients need no text matching. | No. Found by reading the proxy, and covered by a test with a fake upstream. |
| 18 Dec 2026 | Phase 5 proxy | A "budget" refusal has two sources: Otari's 402 and the operator's own cap. Otari's 402 body is not documented to us. | 402 is "budget_refused" with no body parsing. The operator cap is `LLM_PROXY_MAX_CALLS`. | A response header with remaining credit per key would let the proxy warn before the limit. | No. |
| 18 Dec 2026 | Phase 5 proxy | The response has token counts (`usage`) but no cost. A smoke test cannot report cost per call from the API. | The smoke test prints tokens and says where to read the cost. | A cost field per response, in the account's currency. | No. |
| 18 Dec 2026 | Phase 5 proxy | Qwen models in the Otari catalogue fail every request without `max_tokens`, because the request then asks for the whole context window as output (challenge repo note, `agentic-web/docs/providers/otari.md`). | The proxy always sends `max_tokens: 1024`. | Default `max_tokens` on the gateway for each model. | No. Taken from the challenge repo's note. |
| 18 Dec 2026 | Phase 5 proxy | Parameters an OpenAI-compatible client may send, such as `response_format`, can make Otari answer 400 (challenge repo note, Otari issue #2881). | The proxy forwards only `model`, `messages`, `tools`, `tool_choice`, `max_tokens` and `temperature`. | Ignore unsupported parameters instead of failing. | No. Taken from the challenge repo's note. |
| 18 Dec 2026 | Base URL | The base URL must end in `/api/v1`. `/v1` answers 404, and a browser reports that as a CORS error (challenge repo note). | `OTARI_BASE_URL` set to `https://api.otari.ai/api/v1`. | An error page that says the path is wrong. | No. Taken from the challenge repo's note. |
| 18 Dec 2026 | EU keys | EU keys (`otk_v1_eu_`) work only at `eu.api.otari.ai`; the other gateway answers 421 (challenge repo note). | Not used. The proxy uses the default gateway. | Reject an EU key early with the right host named. | No. |

Known issues from the challenge repo, kept for the record:

- Hosted Otari: `alibaba/qwen3-14b` and `alibaba/qwen3-30b-a3b` fail every request without
  `max_tokens` ("maximum context length is 40960 tokens"), because the request then asks
  for the whole context window as output (`agentic-web/docs/providers/otari.md`).
- Base URL must end in `/api/v1`; `/v1` returns 404, which browsers report as a CORS
  error.
- EU keys (`otk_v1_eu_`) work only at `eu.api.otari.ai`; the wrong gateway answers 421.

## Runtime findings (not Otari problems)

These came up while building the hub. They are problems in the challenge runtime, not in Otari. They
are listed here as the gate review asked. Full notes: `docs/RECON.md`, section 13. A draft issue for the
challenge repository: `docs/ISSUE-DRAFT-challenge-runtime.md`.

| Date | Context | What happened | Workaround | Suggested improvement | Reproduced? |
|---|---|---|---|---|---|
| 18 Dec 2026 | Runtime, `byok.js` | The saved BYOK key is mirrored to a cookie on localhost. Cookies are per host name, so every localhost port receives the key. | The hub on `127.0.0.1`, the desks on `localhost` (`config/environments/local.json`). | Keep the key in localStorage, or mirror only for the setup's own host. | No. Read from the source. |
| 18 Dec 2026 | Runtime, `ui.js` line 978 | The consent card shows only the first 140 characters of the request it will send. | The hub draws its own card with the whole sentence. | Show the whole request, or a "show more" control. | No. Read from the source. |