---
name: cx-feedback
description: Work with the platformOS cx_feedback module — sync host reviews, read analysed topics/sentiments and stats, wire access.
---
# Using cx_feedback

Installing, checks after install, stopping AI calls and troubleshooting: README "Install". The module
is not in the registry yet, so it is copied into `modules/`. Never import thousands of reviews without
asking the owner: `import_finished` starts paid analysis unless `analysis_enabled` is `false`.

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
   Survey invites (CX-60): hook `support_survey_invite` → `commands/surveys/invite` (live native
   surveys only; 5 links `/cx/s/<token>?r=1..5`, email `html` + `text`; invite stored in
   `cx_survey_invite`). Opaque tokens: `helpers/survey_token/sign(invite_key)|verify` ({k,x} + HMAC SHA-256, 30 days);
   `queries/survey_invites/find` (key, or survey_id + external_id).
   Answer page (CX-61): public `/cx/s/<token>` → `commands/surveys/answer` (upsert source
   `support_desk`, one answer per ticket; native answers need no agency_id) → hook
   `cx_feedback_response_saved` (again with topics after analysis). Rate limit 20/min per session
   and per token.
   Support Desk (CX-55..59, README "Support Desk integration"): `helpers/integrations/support`
   (hook cx_feedback_ticket_options, memoised; null = no ticket UI, no rule evaluation). Seven
   hooks are the contract between the modules. `commands/tickets/create_for_review` (one link per
   review, `cx_review_ticket`), `review_tickets/for_reviews` (one query per page), filter
   `ticket=yes|no`; CX implements `support_ticket_link_changed` and `support_contact_feedback`.
   Ticket rules: `cx_ticket_rule`, `rules/save|delete|set_enabled|reorder`, editor
   `/cx-feedback/surveys/:survey_key/rules/:rule_id` (`new`), evaluation
   `commands/tickets/evaluate_rules` (first enabled match, ≤ 7 days, background `rule_job`).
7. Never read or log the constant `modules/cx_feedback/ANTHROPIC_API_KEY` outside the client.
   The survey secret `CX_FEEDBACK_SURVEY_SECRET` is read only by `helpers/survey_token/secret`.
8. The seven hooks with Support Desk (core `hook/fire`; neither module depends on the other; an
   empty result = the other module is absent):
   - `cx_feedback_ticket_options` (CX fires, Support implements): none → `{ departments: [{id,
     name}], priorities: ["p0".."p3"], categories: [{key, label}], default_department_id }`.
   - `cx_feedback_ticket_create` (CX → Support): `{ review, survey: {id, key, name},
     department_id, priority, category, rule: {id, name} | null, actor: {type, id, name} }` →
     `{ valid, ticket_id, number, status_label, status_category, url, errors }`.
   - `cx_feedback_response_saved` (CX → Support): `{ survey_id, survey_name, external_id, score,
     comment, topics: [{name, sentiment}] | null, url, answered_at }` → nil.
   - `support_survey_options` (Support fires, CX implements): none → `[{ id, name, status,
     closed }]` (live + closed native surveys) or nil when there is none.
   - `support_survey_invite` (Support → CX): `{ survey_id, external_id, recipient: {email, name},
     properties: {department, agent, category, priority, sla_met}, context: {ticket_number,
     subject}, brand: {name} }` → `{ valid, links: [{score, url}], html, text, expires_at, errors }`.
   - `support_ticket_link_changed` (Support → CX): `{ ticket_id, number, status_label,
     status_category, cx_review_id, url }` → nil.
   - `support_contact_feedback` (Support → CX): `{ email }` → `{ average, count, last_at }`, nil
     for a user `hook_cx_feedback_can_access` refuses or when there are no reviews.
   Without Support: no ticket UI, no rule evaluation. Without CX, Support hides the department
   survey settings and the requester's CX score and sends no surveys.
See README.md for the full contract.
