# D-09 — UI pages: output escaping, one layout, facets, example sign-in

**Status:** decided · 2026-12-08 (CX-11 … CX-16)

## Output escaping
platformOS has two output modes, chosen by the **host app** (`escape_output_instead_of_sanitize`
in its `app/config.yml`). Checked on cx-dev with the XSS fixture
`<script>window.cxXss=1</script><b>bold</b> & "quotes"`:

| Liquid | escape mode (default) | sanitize mode (`false`, Accela MP) |
|---|---|---|
| `{{ x }}` | escaped once | `<b>`, `<i>`, `<img>` pass through |
| `{{ x \| escape }}` | escaped twice (`&amp;lt;`) | escaped once |
| `{{ x \| escape \| html_safe }}` | **unsafe** (html_safe un-escapes) | **unsafe** |
| `{{ x \| raw_escape_string }}` | escaped once | escaped once |

Decision: every `{{ }}` in module views uses `| raw_escape_string`, except
`content_for_layout` and `asset_url`. `html_safe` is only allowed after `| json`
(`tests/ci-static.sh` rule 5). The example app runs in sanitize mode so the e2e suite covers the
riskier mode; the Playwright reviews spec asserts the fixture is shown as text and does not run.

## One layout
`layouts/cx` serves both the full page (module bar: Reviews / Analytics / Dictionary) and the
embedded page (`?embed=1`: no bar, body class `pos-cx-embed`, `postMessage` `cx:resize` and
`cx:url` to a same-origin parent; links and forms keep `embed=1`). A separate `cx_embed` layout
would duplicate the head and the assets for one `if`.

## Facets table (`cx_facet`)
Filter options for agencies and property values come from `cx_facet` rows (kind agency|prop,
key, facet_value, label), kept by `commands/facets/ensure` on every upsert that changes them and
rebuilt by `commands/facets/rebuild` after an import (`import_finished` queues it). Reading
distinct values from 10k+ reviews per page view does not scale; the rows give paged type-ahead
(`/cx-feedback/reviews/values.json`, 200 per page, `more` flag — no silent cap).
The property is `facet_value` because `value` clashes with `cx_setting.value` (text).

## Example sign-in
`/cx-example/sign-in` (example app only, not shipped) signs in a fixed e2e user when the request
carries the constant `CX_FEEDBACK_EXAMPLE_LOGIN_TOKEN` (≥ 24 chars) and a CSRF token (a POST
without one drops the session). The token lives in `tests/.e2e-token` (git-ignored, 0600) and is
created by `tests/data/seed/seed.sh`.

## Parameter hashes
`params.prop` arrives as `ActiveSupport::HashWithIndifferentAccess`, not `Hash`: type checks use
`type_of contains 'Hash'`.
