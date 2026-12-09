# Changelog

## Unreleased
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
