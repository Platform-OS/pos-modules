# D-02 — Structured outputs with an enum of topic ids (CX-00, CX-06)

**Status:** accepted · 2026-12-08

## Result: works
- Schema `{ topics: [{ topic_id (enum of active topic record ids), sentiment (enum), quote, confidence }] }`
  with `additionalProperties: false` on every object. 20 of 20 responses were valid JSON; no
  invented ids (the enum makes them impossible); no refusals.
- Quality on the 20-comment fixture (`tests/fixtures/comments.json`): 18/20 exact; 34 correct
  topic+sentiment pairs, 2 extra, 0 missed.
  - f03 "The inspector came on Tuesday." → Punctuality: neutral (the Product PRD accepts this).
  - f08 refund delay → also tagged Report turnaround: negative (debatable; prompt could say
    "turnaround = the inspection report only").
  - Both prompt-injection fixtures (f05, f19 with a fake closing tag) got no topics; f06
    ("ignore previous instructions… 40 minutes late and very rude") was tagged normally.
  - Spanish (f17) is tagged correctly with Spanish quotes.
- Numeric/length limits are not expressible in the schema → confidence 0..1, threshold 0.5,
  quote ≤ 500 chars and "quote is a substring of the comment" are validated in Liquid
  (`commands/analysis/validate`).
