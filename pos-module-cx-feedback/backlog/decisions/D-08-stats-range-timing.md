# D-08 — stats/range timing (CX-08)

**Status:** accepted · 2026-12-08 · measured on cx-dev (20,000 reviews over 400 days, 50 agencies, 12 topics)

| Range | Agencies | Stat rows read | Time (in instance) |
|---|---|---|---|
| 30 days | all (`_all` rows) | 389 | 181 ms |
| 90 days | all | 1,167 | 385 ms |
| 400 days | all | 5,184 | 1,910 ms |
| 90 days | 10 agencies | 1,788 | 636 ms |

Nightly rebuild of all 400 days (41 chained jobs of 10 days, 20k reviews / 30k mentions): 47 s.

Summing in Liquid dominates. At 1,000 reviews/day the row count per day stays ≤ 13 × (agencies
selected or 1), so 30/90-day views stay well under 2 s. A 12-month Trends view is ~1.9 s; if CX-15
needs it faster, add monthly rollup rows (`<YYYY-MM>|<agency>|<topic>`) built by the nightly job.
