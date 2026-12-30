# D-07 — Stats engine and analysis queue details (CX-06, CX-08)

**Status:** accepted · 2026-12-08

- `_all` stat rows count **every** review of the day (any analysis status), not only analysed
  ones: score counts and averages must match the review list, which shows pending reviews too.
  Mention counts come from mention rows only. (Technical PRD §10 said analysed + no_text.)
- `agency_id` is required by `reviews/upsert` (it is part of every stat key).
- A recount rebuilds one (day, agency) key **and** the day's `_all` rows from a fresh read of the
  day (reviews + mentions, paged), then replaces the rows (one bulk delete, one bulk create).
  Coalescing: the job skips itself when the key's `counted_at` (recount start) is later than its
  `queued_at`.
- Bulk writes: `records_create` (rows as a hash, one call for many) and `records_delete_all` /
  `records_update_all` with a filter (always non-blank). Mention rows of a review are replaced
  with 2 calls; denormalised fields are synced with 1 call.
- Reviews in a Message Batch carry `analysis_error = batched` so the stale re-queue skips them.
- Display properties are stored as JSON text in `properties`; only configured keys, in
  configured order (all keys when none are configured).
