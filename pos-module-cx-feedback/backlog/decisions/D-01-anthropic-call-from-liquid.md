# D-01 — Anthropic Messages API from Liquid (CX-00, CX-05)

**Status:** accepted · 2026-12-08 · measured on cx-dev

## Result: works
- `api_call_send` with module templates `modules/cx_feedback/anthropic_messages` (POST) and
  `anthropic_get` (GET, batch polling). The key is read **inside the template** from the
  constant `modules/cx_feedback/ANTHROPIC_API_KEY`, so it never passes through Liquid
  variables, job arguments or logs.
- Model `claude-haiku-5-5`, header `anthropic-version: 2026-10-21`,
  `output_config: { effort: "low", format: { type: "json_schema", schema } }`. No temperature.
- Latency (API call only, 20 live calls from background jobs): min 506 ms, avg 894 ms, max 1,765 ms.
  Upsert → analysed (event → consumer job → API → store): min 0.9 s, avg 1.9 s, max 3.1 s.
- Tokens per review with the 12-topic dictionary: ~1,552 system-prompt tokens (cached), ~30–45
  uncached input tokens (the comment), ~90 output tokens.
- **Prompt caching works**: 18 of the first 21 live calls read the 1,552-token system prompt from
  the cache (`cache_read_input_tokens`), 3 wrote it. Cost per review ≈ $0.00007 with a warm cache,
  ≈ $0.0002 cold (Haiku 5.5 $0.10 / $0.50 per MTok; cache reads at 10%) → **under $3/month at
  1,000 reviews/day**. The cache is keyed by the system prompt, so any dictionary change starts a
  new cache entry.

## Error mapping (probed through a key-less probe template against httpbin)
| Response | error_type |
|---|---|
| 429, 408, 409, 5xx | transient (retried 1 min, then 5 min; 3 attempts, then failed) |
| other 4xx | permanent (failed at once) |
| timeout / connection failure | transient |
| `stop_reason: refusal` | refusal (failed; Haiku has no fallback) |
| `stop_reason: max_tokens`, unparsable JSON | invalid_output (failed) |
| no constant | not_configured (no call; review stays pending; banner) |

## Platform findings
- **A timeout raises a Liquid error** (`ApiCallFailed: Timeout`) instead of returning `errors`.
  The client wraps the call in `try/catch`. `try/catch` works in pages and background jobs but
  **not in `pos-cli exec liquid`** (strict mode raises everything) — test in jobs.
- Retries are our own delayed `background` jobs (attempt counter), not platform job retries,
  so the attempt number and the final status are under our control.
