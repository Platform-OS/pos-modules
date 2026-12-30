# D-05 — Access through a host hook (CX-00, CX-03)

**Status:** accepted · 2026-12-08

`can/access` fires `modules/core/commands/hook/fire` with hook `cx_feedback_can_access` and
params `{ user, permission }`. Access is granted only when at least one implementation exists
and **every** implementation returns `true`. `false`, `nil` (skipped by hook/fire) or no
implementation = no access. Verified on cx-dev with the example host hook in
`app/lib/hooks/hook_cx_feedback_can_access.liquid` (allow / deny / missing / anonymous).
The result is memoised per request and user (`context.exports.cx_feedback_access`).
Denied requests get **404** from `helpers/require_access` (no hint that the module exists).
