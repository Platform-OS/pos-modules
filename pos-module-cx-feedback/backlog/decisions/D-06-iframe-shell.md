# D-06 — Host shell (iframe) — deferred to CX-17

**Status:** open · 2026-12-08

The same-origin iframe inside the Accela MP React route needs the Accela MP instance and is
tested in CX-17. The module side is ready for either option: every response sends
`X-Frame-Options: SAMEORIGIN`; layouts `cx` and `cx_embed` are part of the UI tickets.
Fallback (Technical PRD §16): module shell through a host layout hook.
