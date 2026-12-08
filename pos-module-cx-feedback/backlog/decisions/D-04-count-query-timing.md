# D-04 — Count-query budget for the Reviews summary (CX-00)

**Status:** accepted with a fallback ready · 2026-12-08

Measured inside the instance (not including pos-cli overhead) on cx-dev with **20,000 reviews
and ~30,000 mention rows** (no 365k instance exists yet; CX-19 repeats this at full size).
Liquid runs queries sequentially, so "8 parallel" = 8 sequential queries in one request.

| Scenario | list (20 rows, sorted) | 1 list + 8 counts total |
|---|---|---|
| no filter (20k match) | 91–155 ms | ~410–480 ms |
| last 30 days (1.5k) | 83–89 ms | ~250 ms |
| 1 year + 2 topics + 3 agencies | 102–107 ms | ~290 ms |
| `contains` word + property pair | 164–171 ms | ~390 ms |

Unfiltered counts grow with table size; at 365k (18×) the unfiltered case may approach 2–4 s.
**Decision:** keep live counts (exact for any filter combination). CX-12/CX-19 must apply the
§16 fallback when the request only has date/agency/score filters: take the summary from
`queries/stats/range` (cx_stat_day) instead of the 8 count queries. Re-measure in CX-19.
