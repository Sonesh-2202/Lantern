# Otari log

Every problem hit with Otari, for the submission's "one real problem and an improvement
suggestion". Newest first. No keys, prompts or responses are recorded here.

| Date | Context | What happened | Workaround | Suggested improvement |
|---|---|---|---|---|

No Otari calls made yet (Phase 0 used no model). Known issues from the challenge repo,
not yet reproduced by us:

- Hosted Otari: `alibaba/qwen3-14b` and `alibaba/qwen3-30b-a3b` fail every request without
  `max_tokens` ("maximum context length is 40960 tokens"), because the request then asks
  for the whole context window as output (`agentic-web/docs/providers/otari.md`).
- Base URL must end in `/api/v1`; `/v1` returns 404, which browsers report as a CORS
  error.
- EU keys (`otk_v1_eu_`) work only at `eu.api.otari.ai`; the wrong gateway answers 421.
