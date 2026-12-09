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
6. Never read or log the constant `modules/cx_feedback/ANTHROPIC_API_KEY` outside the client.
See README.md for the full contract.
