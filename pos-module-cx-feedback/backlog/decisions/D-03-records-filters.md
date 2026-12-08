# D-03 — Records filters for the Reviews page (CX-00, CX-02)

**Status:** accepted · 2026-12-08 · verified on 20,000 seeded reviews against counts computed locally

| Filter | Result |
|---|---|
| `array_overlaps` on array property (OR within) | works (`topic_ids`, `topic_sentiments`, `sentiments`) |
| `array_contains` | works |
| two conditions on the **same** property name (`property_pairs` twice) | works as AND → no `prop_<key>` fallback needed |
| `value_in` on string and on **integer** property (`score`) | works |
| `range` gte/lt on datetime (`reviewed_at`) and gte/lte on date (`review_day`) | works |
| `contains` on text (`search_text`) | works (substring) |
| `fulltext: { keyword, properties: [search_text] }` | **returned 0** → not used |
| keyset cursor: `or: [{reviewed_at < t}, {reviewed_at = t, id < id}]` + sort reviewed_at desc, id desc | works, exact |
| `id: { range: { gt } }` | works (used by helpers/fetch_all paging) |
| `per_page` | 5,000 accepted |

## Gotchas found
- **`array_overlaps: []` matches nothing** → the filter builder omits empty lists.
- **A `null` value is ignored** (matches everything) → every by-id / bulk path goes through
  `helpers/require_filter` (blank-id guard).
- `not_value` includes rows where the property is null.
- Schema property names `model` and `errors` are reserved → the model is stored as `ai_model`.

## Decision
Search `q` = one `contains` condition per word on `search_text` (AND across words), normalised
like the stored value (lower-case, accents folded). Fulltext is not used.
