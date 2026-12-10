# CLAUDE.md — pos-module-cx-feedback

Module `cx_feedback`: AI topic/sentiment analysis of host reviews. Read the monorepo CLAUDE.md
first, then this file, then `backlog/decisions` (D-01 … D-07).

## Loop
validate (`pos-cli check run`) → deploy to the dev env (`pos-cli deploy cx-dev`; never another
env) → `sh tests/run-unit.sh cx-dev` (one request per test: all at once exceeds the 20 s gateway
limit) → `npm run test:static` → `npm run pw-tests`. Keep every unit test under ~10 s.

## Layering (ci-static.sh enforces)
- Pages: `include 'modules/cx_feedback/helpers/require_access'` first, `metadata.permission`,
  `helpers/require_csrf` on POST; read data only through `lib/queries`.
- Partials never call queries, commands or GraphQL; `html_safe` only after `json`.
- Only `core` and `common-styling` may be referenced from module code.
- The API key constant is read only in `api_calls/anthropic_*`, `commands/anthropic/messages`,
  `queries/analysis/status`, `helpers/config_status`. Never log it, the request or the comment.

## Data rules
- Every by-id or bulk write goes through `helpers/require_filter` (a null filter value matches
  every row). `records_delete_all` / `records_update_all` always get a non-blank filter.
- Multi-row reads in background work use `helpers/fetch_all` (id keyset, no caps); pages use
  `queries/reviews/search` (reviewed_at/id keyset). Exception (CX-51): survey-field analytics
  (`stats/live`, `analytics/by_field`) call `fetch_all` with `max` (20,000 reviews).
- Stats rows are recounted exactly (never incremented).
- Reviews, mention rows and stat rows carry `survey_id` (CX-47); every read of them is scoped to
  one survey (blank = `settings.default_survey_id`). Test fixtures written straight to the tables
  set `survey_id` (`cx_test/survey_id`).
- Background jobs inherit no variables: pass every value; filters inside tag arguments are dropped.

## Platform gotchas found here
- Schema property names `model`, `errors` are reserved (we use `ai_model`).
- `array_overlaps: []` matches nothing → omit empty conditions. `not_value` includes nulls.
- `fulltext` on our text property returned 0 → search uses `contains` per word.
- A hash stored with `value` comes back from `property_json` as a string → hashes use `value_json`
  (helpers/props does this). JSON key order is not kept.
- `'2001-05-01' | to_time: tz` parses as **noon**; append `' 00:00'` for midnight.
- `api_call_send` timeout raises a Liquid error; `try/catch` handles it in pages/jobs but not in
  `pos-cli exec liquid`.
- No `transliterate`/`in_time_zone` filters; `add_to_time` units are `d`, `h`, `m`.
- `records_delete_all(sync: true)` on ~20k rows times out (504); use `sync: false` for big cleanups.
- Liquid strings have no escapes: build JSON with hash literals or single-quoted strings.
