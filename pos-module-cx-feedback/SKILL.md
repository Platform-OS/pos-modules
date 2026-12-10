---
name: cx-feedback
description: Work with the platformOS cx_feedback module — sync host reviews, read analysed topics/sentiments and stats, wire access.
---
# Using cx_feedback

1. Host access: implement `app/lib/hooks/hook_cx_feedback_can_access.liquid` (return true to allow).
2. Sync reviews: `modules/cx_feedback/commands/reviews/upsert` (object with source, external_id,
   agency_id, score, reviewed_at, comment, …); delete with `commands/reviews/remove`.
3. Import: `commands/install/import_started` → upserts → `commands/install/import_finished`.
4. Read: `helpers/filters_from_params` → `queries/reviews/search` / `summary` / `mentions`;
   `queries/stats/range` for analytics; `queries/analysis/status` for the status strip.
5. Shared review filter (notifications, recipient lists): provider file
   `lib/notifications/filters/cx_reviews` → form `filters/review_filter`, `queries/filters/options`,
   `helpers/filters/match`, `queries/filters/people`, `helpers/filters/sentence`,
   `commands/filters/check`. Trigger `cx_review_analysed` (payload `queries/reviews/payload`);
   host consumers call `commands/reviews/mark_notified` and fire only when `first`.
   Reviewer: `customer_id` / `customer_email` on upsert; `commands/reviews/backfill_customers`.
6. Surveys (iteration 3): every review belongs to a `cx_survey` (`queries/surveys/find` by id or
   key, `queries/surveys/all`; `commands/surveys/create|update|set_status`). Upsert/remove take
   `survey_key` (or `survey_id`); without it the survey whose `source` matches, else the default
   survey. Stats keys are `<survey_id>|<day>|<agency>|<topic>`; `stats/range`, `filters_from_params`
   and Drivers take `survey_id` (blank = `settings.default_survey_id`). Migration:
   `commands/migrations/surveys_v1` (idempotent; runs on deploy and in install).
   Survey fields (`cx_survey.fields`, via `helpers/survey_fields`) replace `settings.property_keys`.
   The shared filter JSON carries `survey_id` (blank = default survey) and `props` {field: [values]};
   `queries/filters/options` takes `survey_id` (without it: default + `by_survey`). Facets are per
   survey. Payload has `survey`, `survey_url`; trigger param `base` builds the survey URL.
   Pages (CX-49): `/cx-feedback/surveys/:survey_key/reviews|analytics|drivers`, `/cx-feedback/dictionaries`;
   old URLs 301 there with the query kept. Route param is `survey_key` (never `slug`/`action`).
   Surveys list `/cx-feedback/surveys` (CX-50): `queries/surveys/all, totals: true` (`queries/surveys/totals`).
   Survey pages (CX-51): header `surveys/header`; `stats/range` takes `props` (survey field filter,
   computed live); `queries/analytics/by_field` (key) for the By agent table.
   Settings (CX-52): `/cx-feedback/surveys/:survey_key/settings`, `commands/surveys/settings`;
   `queries/support/ticket_options` (hook cx_feedback_ticket_options; null = Support absent).
   New survey (CX-53): `commands/surveys/new` (key from the name); CX implements the hook
   `support_survey_options` ([{id, name, status, closed}]). Starter topics (CX-54):
   `commands/topics/add_support_starter` (once).
7. Never read or log the constant `modules/cx_feedback/ANTHROPIC_API_KEY` outside the client.
See README.md for the full contract.
