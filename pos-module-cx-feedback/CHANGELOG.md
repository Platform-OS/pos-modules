# Changelog

## Unreleased
- Performance (CX-19): with 10,000 reviews, Reviews, Analytics and Drivers answer in under 2 s (p95),
  except Analytics by day over several years (2.6-2.9 s); `range=all` starts at the first review day.
  Fix: `import_finished` rebuilds the last 400 days first, then older days from the oldest review on.
- Fix: `analysis_enabled = false` also stops the Batches API backfill; it was only checked for live calls.
- Docs (CX-21): README "Install" rewritten as numbered steps, with checks after install, cost and
  how to stop AI calls, troubleshooting, manual recount and update notes.
- Security (CX-20): access answers are remembered per permission; bad dates, cursors and multi-line
  values no longer cause errors or pass checks; a comment cannot close its untrusted-data tag;
  survey answers ignore array and hash values.
- Docs (CX-66): README and SKILL list the seven Support Desk hooks with their exact params and
  results as implemented (`support_survey_options` may return nil; `support_survey_invite`
  returns `errors` and takes optional `host` / `days`; `support_contact_feedback` answers only
  for users `hook_cx_feedback_can_access` lets in; rule tickets use a `system` actor), where each
  is implemented and fired, what each module shows when the other is absent, the steps to turn
  the integration on, the 422 answers of the survey page and the `support_starter_topics` setting.
- Ticket rules (CX-59): table `cx_ticket_rule`; `rules/save` (B/C/E), `rules/delete`,
  `rules/set_enabled`, `rules/reorder`; Survey settings "Ticket rules" list (Enabled switch, move,
  Edit, New); editor `/cx-feedback/surveys/:survey_key/rules/new|:rule_id` with the shared filter,
  30-day match count (`rule-count`), department / priority / category, delete with confirmation;
  evaluation in the `ticket_rules` consumers of `cx_feedback_review_analysed` and
  `_analysis_failed` (`commands/tickets/evaluate_rules`, background `tickets/rule_job`, log
  `rule_ticket_failed`); Surveys list `rules_count`.
- Create ticket, badge and Ticket filter (CX-57): table `cx_review_ticket`;
  `commands/tickets/create_for_review` (one ticket per review, hook `cx_feedback_ticket_create`);
  `review_tickets/for_reviews|find|review_ids`; card badge (green when solved/closed) or Create
  ticket dialog (`POST …/tickets`, `pos-cx-tickets.js|css`); filter `ticket=yes|no`.
- Support integration hooks (CX-55): `helpers/integrations/support` (hook
  `cx_feedback_ticket_options`, memoised; no ticket UI without it); CX implements
  `support_ticket_link_changed` (`commands/tickets/update_link`) and `support_contact_feedback`
  (`queries/contacts/feedback`); the seven-hook contract in README and SKILL; example-app
  stand-ins for Support in tests.
- Survey answer page (CX-61): public `/cx/s/<token>` (layout `cx_public`, prototype S17): GET
  `?r=1..5` saves the score, optional comment (≤ 2,000 server-side), change score, thank-you,
  expired / closed / invalid pages, 429 over 20 requests a minute per session or per invite;
  `commands/surveys/answer` (+ `resolve`, `rate`, `session_rate`, `notify`); hook
  `cx_feedback_response_saved` on save and, with topics, from the consumer
  `cx_feedback_review_analysed/response_saved`; `reviews/upsert` no longer requires `agency_id`
  for native survey answers (`_none`); translations `survey_answer.yml`; ci-static rule 1 lets
  the public pages through when they verify the token.
- Survey invites (CX-60): constant `CX_FEEDBACK_SURVEY_SECRET` (created by `install/apply`,
  read only by `helpers/survey_token/secret`, ci-static rule 7); opaque signed tokens
  `helpers/survey_token/sign|verify|mac` (payload: random invite key + expiry); table
  `cx_survey_invite` (`queries/survey_invites/find`); `commands/surveys/invite`
  (5 links, inline-styled email HTML and text) and the hook `support_survey_invite`.
- Iteration 3, surveys data model (CX-47):
  - table `cx_survey`; `queries/surveys/find|all|resolve`, `commands/surveys/create|update|set_status`
    (Build/Check/Execute; unique slug key, scale fixed at 1..5), `commands/surveys/ensure_default`;
  - `cx_review` + `survey_id`, `channel`, `context`, `answered_by_email`; unique by
    (survey_id, source, external_id); `reviews/upsert` and `reviews/remove` take `survey_key` /
    `survey_id` and fall back to the survey with the review's source, then the default survey;
  - `cx_stat_day` and `cx_review_topic` + `survey_id`; stat key `<survey>|<day>|<agency>|<topic>`;
    `stats/recount_key|recount_range|replace_rows|dedupe|range|schedule`, Drivers, Trends, the
    review list and summary read one survey (default: `settings.default_survey_id`);
  - idempotent migration `commands/migrations/surveys_v1` (module migration
    `20261209120000_surveys_v1` and `install/apply`): default survey `inspection_reviews`, reviews
    assigned in batches of 500, stats recounted per batch of days.
- Support starter topics (CX-54): Dictionaries "Used by" line; offer (Dictionaries and
  Surveys list) to add the six Support topics once, `commands/topics/add_support_starter`,
  POST `/cx-feedback/dictionaries/starter`, setting `support_starter_topics`.
- New survey (CX-53): `/cx-feedback/surveys/new` form + POST, `commands/surveys/new`,
  `helpers/survey_key` (unique key from the name), `queries/surveys/new_defaults`, live
  email preview, Publish / Save draft; hook `support_survey_options`
  (`queries/surveys/published`).
- Survey settings (CX-52): page `/cx-feedback/surveys/:survey_key/settings` (+ POST with CSRF),
  `commands/surveys/settings` (B/C/E over surveys/update and set_status), field labels and
  "Use as filter", status with close warning, ticket rules slot behind
  `queries/support/ticket_options` (hook cx_feedback_ticket_options); partial `ui/text_field`;
  translations for the settings messages; e2e seed restores the support survey each run.
- Survey pages (CX-51): header partial `surveys/header` (origin label, totals line, Survey
  settings gear, tabs keeping survey-field filters); survey filter fields as filter groups on
  Reviews, Analytics and Drivers, Agency only for imported surveys; native cards show the first
  three filter fields in the meta line; `stats/range` with `props` → `stats/live` (from the
  records); Analytics "By agent" table (`queries/analytics/by_field`, sortable, row click
  filters); `fetch_all` gains `max`; chart hit areas get `role="img"` (axe); e2e seed adds the
  native survey `e2e-support`.
- Surveys list (CX-50): page `/cx-feedback/surveys` (cards with totals from the stat rows, 30-day
  change, last answer, Draft label, empty state, "+ New survey" → placeholder `/surveys/new`);
  `queries/surveys/totals`, `surveys/all` `totals: true`; `/cx-feedback` now opens the list.
- Navigation (CX-49, module part): survey pages `/cx-feedback/surveys/:survey_key/reviews|analytics|drivers`
  (breadcrumb, survey tabs; unknown key = 404) and `/cx-feedback/dictionaries`; 301s from
  `/cx-feedback`, `/reviews`, `/analytics/*` and `/dictionary`, keeping the query string
  (`helpers/request_query`, `helpers/survey_redirect`); module bar Surveys / Dictionaries
  (none in embed mode); items and values.json take `survey=<key>`.
- Survey fields and survey-scoped shared filter (CX-48):
  - `cx_survey.fields` replaces `settings.property_keys` (fallback kept, `helpers/survey_fields`);
    upsert keeps only the survey's field keys; `queries/surveys/current` (memoised);
  - filter JSON + `survey_id` and `props` (generic survey fields); no `survey_id` = default survey;
    `match`, `sentence`, `options` (+ `by_survey`), `people`, `check`, `filters_from_params`,
    `facets/values|labels` are survey-scoped; the form partial has a survey select;
  - `cx_facet` + `survey_id`, uids prefixed by survey; migration `20261210090000_facets_by_survey`;
  - payload + `survey {id,key,name}`, `survey_url`; trigger param `base` →
    `<base>/cx-feedback/surveys/<key>/reviews?review=<id>` (`link` still honoured).
- Iteration 2 (CX-24 – CX-29), notifications and recipient lists:
  - reviewer on reviews: `customer_id`, `customer_email` (upsert, copied onto mention rows),
    `notified_at`; `commands/reviews/backfill_customers`;
  - shared review filter: `queries/filters/options`, `queries/filters/people`,
    `helpers/filters/match`, `helpers/filters/sentence`, `commands/filters/check`, form partial
    `filters/review_filter` (vanilla JS, WCAG 2.1 AA); the five filter property keys are always
    kept in `property_pairs`;
  - notifications definition files: provider `cx_reviews`, trigger `cx_review_analysed`
    (payload `queries/reviews/payload`), default texts, group `cx_feedback`;
  - event `cx_feedback_review_analysis_failed`; `commands/reviews/mark_notified`;
  - Reviews page: `?review=<id>`.
- UI pages (CX-11 – CX-16): layout `cx` with embed mode, Reviews (filters, search, infinite
  scroll, cards), Analytics Drivers and Trends, Dictionary (add / edit / delete topics, status
  strip, Retry failed); `cx_facet` filter options; `app_title` setting; D-09.
- Backend (CX-00 – CX-10): data model, access hook gate, settings, review sync contract,
  Anthropic client, analysis pipeline with structured outputs, status and retry, stats engine
  with nightly recount, install generator, backfill (jobs and Message Batches).
