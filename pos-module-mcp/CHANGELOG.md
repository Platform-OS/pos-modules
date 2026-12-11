# Changelog

All notable changes to **pos-module-mcp** are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **No engine write feeds the deprecated legacy records search index any more.** All 16 of the
  module's bookkeeping writes — the chain lock, the rate counter, the token lifecycle (touch, claim,
  rotate, suspend, revoke, bulk revoke, ui_apps), the approval and oauth lock rows and the agent
  setting — now pass `_index_update: false`. The argument defaults to `true`, so every one of them was
  also indexing the row into Elasticsearch, with a refresh, *inside the statement*. Nothing reads that
  index: its only reader is the deprecated `customizations` query, which the engine does not use, and
  the platform's own schema describes the argument as "Deprecated… can get very slow for larger
  amounts of data".

  It is worst on the ledger mutex, where `ledger/append` makes two such updates to the same row while
  holding the lock every other append queues behind — so the index write was paid inside an
  instance-wide critical section. From the platformOS analysis of the 2026-12-05 load incident on the
  shared `ps-01` stack: that `record_update` went from 2.0 ms to 667 ms, open transactions reached
  11.6 s, and 1.1–1.8k index operations a minute were attributed to it.

  What it saves is **per-instance** and `tests/perf/index-update-bench.mjs` is how to find out: on a
  busy instance the index was ~55 ms of every bookkeeping `record_update`, on a smaller one the
  difference was inside the noise. `tests/ci-static.sh` now fails if any engine `record_update` or
  `records_update_all` omits the opt-out — which is how the sixteenth call site, a
  `records_update_all` spelled across several lines, was found after a hand grep had reported fifteen.

- **A keyed mutating `tools/call` no longer blocks every other caller on the instance.** It took the
  single `mcp_chain_lock` row — the mutex every ledger append serialises on — before running its
  handler and held it until the transaction committed, so one caller's slow tool stalled every other
  caller's attestation. platformOS measured transactions open up to 11.6 s during the 2026-12-05 load
  incident.

  It now locks one row per (key, principal, tool) in the new `mcp_idem_lock` table, so only the retries
  of one call wait for each other. Measured on a consuming instance, four parallel calls to a ~450 ms
  mutating tool: with four DIFFERENT keys 4253 ms before and 2032 ms after, against an unkeyed control
  of 1825 ms that did not move. The concurrent same-key case still executes exactly once.

  The guarantee is unchanged and so is its shape: the lock is taken as the first operation inside the
  transaction and held to commit, so the mutation, its replay record and its ledger entry stay atomic
  (§11.1). The lock row is found-or-created OUTSIDE that transaction, because a row created inside it is
  invisible to the concurrent retry that needs to block on it — both callers would then create a row,
  lock different rows and execute in parallel. Two callers that race to create one converge on the
  lowest id, as `ledger/append` already does for the chain lock, and if no lock row can be established
  the call falls back to the ledger mutex rather than running unprotected.

  Rows are swept by `commands/maintenance/sweep`; they expire an hour after the idempotency window they
  protect. `tests/ci-static.sh` now fails if `ledger/append` is ever moved above the key lock, which
  would make the two locks acquirable in opposite orders and deadlock only under concurrency.
  Design, alternatives and what was rejected: `docs/decisions/0002-serialize-keyed-retries-on-a-per-key-lock.md`.

- **The OAuth and discovery endpoints answer whatever `Accept` header the client sends.** This was
  the cause of the connector failure the entries below were chasing, and they did not fix it. A page
  declared `format: json` is routed to only when the request's `Accept` header resolves to json.
  Measured against a live instance, on the authorization server metadata document:

  | `Accept` | Status |
  | --- | --- |
  | `*/*` (curl's default) | 200 |
  | `application/json` | 200 |
  | `application/json, text/event-stream` (the MCP transport) | 200 |
  | `application/json, text/plain, */*` (the default of several HTTP clients) | **404** |
  | `text/html,application/xhtml+xml,…` (any browser) | **404** |
  | *no `Accept` header at all* | **404** |

  The 404 comes from the router, before the page runs, which is what made it hard to find: the
  document answered 200 with valid metadata to every probe we made by hand, and the diagnostic
  logging added to the documents never fired for the reporting client — not because the client never
  fetched them, but because its requests were refused one layer above the page and logged nothing.
  An earlier conclusion that the client "never requests discovery" was drawn from that silence and
  was wrong.

  It was not only discovery: `POST /oauth/token` and `POST /oauth/register` answered 404 to the same
  headers, so a client that got through discovery would have failed at the token exchange instead.

  This is the platform's documented behaviour, not a quirk: an `Accept` header is "only used if it
  lists specific types, or is exactly `*/*`", a mixed one such as axios's `application/json,
  text/plain, */*` "is ignored, and the request is treated as html", and a request with no `Accept`
  header "is treated as an html request"
  ([pages documentation](https://documentation.platformos.com/developer-guide/pages/pages)). An html
  page is therefore exactly what an ordinary HTTP client is asking for, and that is what these pages
  now are. Worth knowing alongside it: `X-Requested-With: XMLHttpRequest` makes the `Accept` header
  always count, and an html page answers requests in other formats as a fallback "only if no page in
  that format exists for the slug" — which is how `Accept: application/json` reaches these pages, and
  why `app/config.yml`'s `html_format_exact_match` must stay off.

  Seven pages dropped the format and now declare their own content type: the four well-known
  documents, `oauth/token`, `oauth/register` and `oauth/revoke`. Each one is renamed (the format comes
  from the filename as well as the frontmatter; removing `format: json` from the frontmatter alone
  changed nothing, because the `.json` in the name still set it. The documentation gives the
  frontmatter key precedence when both are present, so `format: html` would have done the job without
  renaming — the names were changed anyway, so that a file called `.json.liquid` cannot sit there
  claiming a format it does not have), declares `layout: ''` so no layout wraps the JSON, and
  writes its body with `print` instead of `echo`. Without the json format the page's output is
  sanitized: measured on the instance, a hash is serialized to JSON and not re-escaped, so `echo` and
  `print` are byte-identical for a hash body, while a *string* body is HTML-escaped and would render
  `{"error":"x"}` as `{&quot;error&quot;:&quot;x&quot;}`. Every document body here is a hash, so the
  escaping of anything these responses reflect — `client_name` and `redirect_uris` in the registration
  response, the only client input any of them echo — is unchanged; `print` is used throughout because
  two of these pages already have a string `not_found` branch, and that difference fails silently.
  The content type is set once, in
  `queries/oauth/endpoint_headers`, which every one of these pages already called; a caller passing
  its own `Content-Type` in `base` keeps it.

  Then the same change was applied to the three that were left, so no page in the module declares the
  format any more: `/mcp` itself, `mcp-health` and `mcp-admin/ledger-export`. `/mcp` was reached by
  conforming clients, because the MCP transport sends `application/json, text/event-stream` — but a
  JSON endpoint that 404s for an ordinary HTTP client is a defect whoever the client is. The other two
  showed what that costs: a monitor sending no `Accept` header was told the health endpoint did not
  exist, and the console's ledger-export link 404'd because a browser sends a browser `Accept`.
  `ledger-export` is the one page whose body is a string rather than a hash, so it is also the one
  where `echo` was actively corrupting output — its `| json` serialization is kept exactly as it was,
  so the archived bytes do not change. Both it and the health probe now set `Cache-Control: no-store`
  explicitly, which the format no longer implies; the export is audit data behind an operator gate,
  and a cached liveness answer would report a dead instance as healthy.

  `tests/oauth.test.mjs` now covers all of this against a live instance: each discovery document is
  fetched with three real `Accept` headers (an API client's, the default of several HTTP libraries, a
  browser's) and must answer 200 with a JSON content type, and the 401 challenge is followed to the
  URL it advertises, which must serve this resource's metadata. The suite previously asserted the
  challenge contained the ROOT metadata URL, which is what failed when the challenge became
  path-aware — a stale expectation, not a regression; it now asserts the path-aware URL, which is the
  canonical one under RFC 9728 §3.1.

- **OAuth discovery is reachable from a browser-based client.** A client that cannot complete the
  discovery hops concludes the server offers no OAuth at all, so every one of these failed the same
  way: the connector reported "unable to detect auth" rather than any error a log would show.
  - **CORS preflight for `/mcp`** (`mcp-preflight.liquid`). A cross-origin POST carrying
    `Authorization` or `Content-Type: application/json` is preflighted. `OPTIONS /mcp` had no page,
    so it answered 404, the browser never sent the POST, and the 401 that advertises this server's
    discovery was never produced. Every OAuth endpoint already had a preflight page; the endpoint a
    client reaches first was the one without.
  - **CORS preflight for the three discovery documents** (`.well-known/oauth-authorization-server`,
    `.well-known/oauth-protected-resource`, `.well-known/oauth-protected-resource/mcp`). Same
    omission, one hop later: `OPTIONS` on all three answered 404 while `OPTIONS` on every endpoint
    answered 204. A plain `GET` is not preflighted, so curl and any server-side client fetched them
    without trouble — a browser-based client that sends `Authorization` or `MCP-Protocol-Version`
    with the fetch got the 404 and never issued the `GET`. Reported from Mistral's connector as
    *"The Protected Resource Metadata pointed to an authorization server, but fetching its
    /.well-known/oauth-authorization-server document failed"*, against an instance whose `GET`
    answers 200 with valid metadata and `Access-Control-Allow-Origin: *`.
  - **The 401 challenge advertises the PATH-AWARE metadata URL**
    (`queries/oauth/resource_metadata_url`, used by `identity/resolve_principal`). RFC 9728 §3.1
    builds the metadata URL from the resource's path: this server's resource is
    `https://<host>/mcp`, so its document is at `/.well-known/oauth-protected-resource/mcp`. The
    challenge advertised the root document instead. Both are served and return the same thing, so a
    client that follows the header always worked — but a client that derives the canonical URL for
    itself, which is what the MCP connector documentation describes, was never pointed at an address
    we advertised. Confirmed afterwards in the log: the reporting client fetches
    `/.well-known/oauth-protected-resource/mcp`, the path-aware address, not the root one.

    The URL is now derived in one partial and used by all three challenges that carry the parameter —
    the 401 from `identity/resolve_principal` and the `insufficient_scope` 403s from `rpc/tools_call`
    and `resources/read_provided`, which went on building the root form inline and so advertised a
    different URL than the 401 did. Inline copies are how the challenge and the documents came to
    disagree in the first place.
  - ~~**Authorization server metadata at the path-inserted URL too**
    (`.well-known/oauth-authorization-server/mcp`).~~ **Added and then removed in the same cycle; it
    never shipped.** It was a guess at the connector failure, it did not fix it (the cause was the
    `Accept`-header routing above), and it is not a URL any conforming client constructs: RFC 8414
    §3.1 inserts the *issuer's* path and this issuer has none. A client that did ask there would have
    used `https://host/mcp` as the issuer identifier, and both RFC 8414 §3.3 and the MCP discovery
    rules then require it to reject a document whose `issuer` is `https://host` — so the page could
    only ever have helped a lenient client while misleading a strict one. The log confirms the
    reporting client fetches the root document. The page and its CORS preflight are gone, and
    `tests/unit/mcp-machine-endpoints-ignore-accept.test.mjs` fails if either comes back.
  - **`Access-Control-Expose-Headers: WWW-Authenticate, MCP-Protocol-Version`**
    (`queries/oauth/endpoint_headers`). `Allow-Origin` alone does not make a response header readable
    to script: a browser exposes only the CORS-safelisted ones. `WWW-Authenticate` on the
    unauthenticated 401 *is* the first discovery hop, so without exposing it the request succeeded,
    the client read nothing and concluded there was no OAuth.
  - **CORS headers on the unauthenticated `/mcp` response** (`mcp.json.liquid`). The CORS set was
    merged into the dispatch headers only when the dispatcher returned some of its own, which skipped
    the 401 — the one response a client doing discovery actually reads.

### Changed

- **`tokens/for_user` can be paged** (`graphql/tokens/for_user.graphql`): optional `$page` and
  `$per_page`, and `total_entries` in the result. The defaults preserve the previous behaviour, so no
  caller changes. Without the total, a consumer could not tell a complete list from the first page of
  a longer one, and a console listing a capped page as though it were a count said "50" for an
  account holding closer to 200.

## [0.3.0] - 2026-11-24

### Added

- **Per-agent tool switches** (`mcp_agent_setting`, `helpers/identity/agent_key`,
  `queries/agents/*`, `commands/agents/*`). A person chooses which tools each of their
  agents may use, stored against the person and the agent key rather than a token, so the
  choice survives an OAuth refresh. Enforced on `tools/call`, on in-process `invoke` and
  when an operator approves something proposed earlier; narrowed out of
  `registry/for_agent` and of a `principal`-scoped `tools/list`, while an `open`
  `tools/list` is left alone so its `public` cache hint stays honest. Restrictions
  accumulate with `allowed_tools` and neither widens the other. An app builds a panel on
  `queries/agents/for_user`, `commands/agents/set_tools` and `commands/agents/revoke`,
  each scoped by the acting user. `tokens/find_by_id` now also selects `label`, which is
  half of the agent key for a manual token.
- **The approval gate as a switch** (`approval_enforced`, `approval_partial`,
  `queries/approval/enforced`). An instance can stop enforcing the human-in-the-loop gate,
  and an app can answer for itself so its admins flip it in their own screens instead of
  editing a constant. The partial wins over the config key; only an explicit `false` turns
  the gate off, and it is resolved per request rather than from the cached registry, so
  turning it back on takes effect on the next call. The partial is given `tool_name`, the
  tool being called, so an app can gate some tools and not others — an internal note goes
  straight through while a reply to a customer still waits for a person. Both gate call
  sites pass it (`commands/rpc/tools_call`, `commands/execute/invoke`), and a partial that
  does not declare the parameter ignores it and keeps answering for every tool.
- **Per-principal rate limit** (`defaults.rate_limit_per_principal_per_min`, 180; `0`
  disables it). The rate limit on `tools/call` and provider `resources/read` became
  per-token, so a person could raise their own limit by minting more tokens. Every call
  is now also counted in one bucket per person (`principal:<id>`), across all of their
  tokens and OAuth grants, checked after the per-token limit (`limits/check_call`). Over
  it the call gets the same `-32004` (`resources/read`: `429 / -32002`) with
  `Retry-After` and a ledger entry, but no violation: the person's other tokens can fill
  that bucket, and they must not get the calling token auto-suspended. A per-token
  refusal still counts as a violation for the calling token.
- **App fields on the OAuth approval page** (`oauth_consent_partial`,
  `oauth_approved_partial`; docs/oauth.md). An app can show checkbox fields on the
  approval page (for example "Which vaults may this app use?") and act on the ticked
  values after Approve. The hooks exchange data only: the engine renders and escapes the
  fields, passes the approved hook only the fields it showed (with `shown`), takes the
  person and the client from the session, and runs it only after Approve with a valid
  CSRF token. A hook that raises is logged and never blocks the sign-in.
- **MCP Apps declarations** (docs/mcp-apps.md). A manifest may declare
  `ui: { resource_uri, visibility }`; `tools/list` serves it as `_meta.ui { resourceUri,
  visibility }`, so hosts that support MCP Apps show the tool's card. An app-only tool
  (`visibility: ["app"]`) is listed in `tools/list` and answers `tools/call` (under its
  policy, scopes, rate limits and the ledger) only for a signed-in client that declared
  the `io.modelcontextprotocol/ui` extension with `text/html;profile=mcp-app`: per request
  for a modern client, and for an older one as recorded on its token at its last
  `initialize` (new `mcp_token.ui_apps`, `helpers/protocol/apps_client`). For any other
  client it is not listed and is an unknown tool. It is left out of
  `queries/registry/for_agent`, and `commands/execute/invoke` answers it as an unknown
  tool. Visibility is enforced by the host and is not a security boundary. A malformed `ui` (another key, a URI outside `ui://`, an empty or unknown 
  visibility) excludes the tool. Provider `resources/read` content items keep their
  `_meta` when it is an object, so a card's `_meta.ui.csp` reaches the host. Tools without
  `ui` are served exactly as before.

### Changed

- **Discovery without a token is challenged too** (`oauth.challenge_initialize`, on by
  default). `tools/list`, `prompts/list`, `prompts/get`, `resources/list`,
  `resources/templates/list` and `resources/read` without a bearer now answer `401` with
  the `WWW-Authenticate` pointer, like `initialize` and `server/discover`, instead of an
  empty or anonymous list that a client reports as "no tools". `ping` and notifications
  stay open. With `challenge_initialize: false` discovery stays open as before.
- **`oauth.challenge_initialize` is on by default.** `initialize` and `server/discover`
  without a bearer now answer `401` with the `WWW-Authenticate` pointer to the OAuth
  metadata, so clients that start sign-in only on a 401 at connect time (Claude, Grok)
  sign in instead of connecting anonymously with no tools they can call. Clients that send
  a token are unaffected, and no tool ever ran without one. Set
  `MCP_CONFIG {"oauth":{"challenge_initialize":false}}` to keep the handshake open.

### Fixed

- **Results are checked against the tool's `output_schema` before they are served.** The
  module published `output_schema` as `outputSchema` but never checked results against
  it, so a handler result that broke it (a string where the schema says integer, a
  missing required key, a key outside `additionalProperties: false`) was served as a
  success, against the MCP rule that a server MUST return conforming structured results.
  `execute/run` now validates every `ok: true` result of a tool with an `output_schema`
  (`validate/json_schema` gains an output mode: type lists with `"null"`,
  `additionalProperties` honoured as declared, formats other than uuid/email/date/
  date-time left as annotations). A result that does not conform is not served: the
  caller gets a generic tool error (`isError: true`, no `structuredContent`, no field
  names), the log gets `mcp.output_schema_mismatch` with the violations, and the ledger
  records `error` with `error_code -32603`; a mutating call is rolled back
  (`rolled_back`, `-32003`). Tools without `output_schema` are unaffected. A tool whose
  handler returned non-conforming results before now fails those calls, so check
  results against the schema (docs/authoring-tools.md, "Output-schema reference").
  New gated test fixtures `test_bad_output` and `test_bad_output_write`.
- **Schema checks follow JSON Schema where they used to differ** (arguments and results).
  - A null result value for `{"type": ["string","null"], "enum": [...]}` is accepted
    only if the enum lists null too.
  - `pattern` is evaluated with ECMA-262 anchoring (new `helpers/validate/ecma_pattern`):
    `^` and `$` anchor the whole value, as clients read them, instead of any line (see
    Security).
  - `format` checks match the whole value: a valid `uuid` or `date` followed by a
    newline and more text is rejected. `date-time` is a full RFC 3339 date-time: a real
    calendar day, hours/minutes/seconds in range, and a required time zone (`Z` or
    `±hh:mm`). An argument such as `2026-01-01T00:00:00` without a zone is now rejected.
  - At load, every schema node must be an object and every keyword value must have its
    JSON Schema type (numbers for the range keywords, non-negative integers for the
    length and item counts, an array of strings for `required`, a non-empty array for
    `enum`, objects for `properties` and `items`, strings for `pattern`, `format`,
    `description` and `title`), and `pattern` must compile. Such a schema used to load
    and then crash the validator (`"maximum": "10"`, a `pattern` that does not compile,
    `items: [...]`) or be enforced differently from how clients read it (draft-4
    `"exclusiveMinimum": true`). A tool with such a schema is now excluded from
    `tools/list`. New gated fixtures `test_bad_schema_crash`, `test_bad_schema_values`.

### Security

- **A `pattern` no longer passes a value whose first line matches.** Patterns were
  evaluated with Ruby regex semantics, where `^` and `$` match at every line, so
  `^[^<>]*$`, the HTML guard the docs recommend, accepted `"ok\n<script>"` as an
  argument. Patterns now anchor the whole value (ECMA-262, as JSON Schema specifies).
- **The Approvals tab shows the arguments each pending action will run with.** The
  queue showed only the tool, the requesting token's label (chosen by its owner) and the
  principal, so two requests to the same tool from the same user looked identical, and an
  operator approved a phishing broadcast or a destructive change blind.
  `graphql/approvals/list` now selects `arguments_json` and `tool_version`, and each
  pending row in `/mcp-admin?tab=approvals` lists every argument in full under the
  request (strings as text, other values as JSON), HTML-escaped and never truncated. The
  confirmation names the tool and the principal, and the "requested by" column is marked
  as the token label.
- **Every outcome of an approval-gated request is in the ledger.** Only the request
  (`pending_approval`) and an approved execution that ran or rolled back were ledgered;
  every other outcome lived only on the editable `mcp_pending_approval` row. Now each one
  is a ledger entry with the request's `request_id` and who decided in `authz_reason`:
  an operator rejection (`rejected`, `rejected_by:<user id>`), a bulk rejection
  (`bulk_rejected_by:<user id>`), a `tasks/cancel` withdrawal (`cancelled`,
  `cancelled_by:requester`), an expiry (`expired`), and an approved request refused at
  execution time because the tool is gone, the requester's access was revoked, the
  arguments no longer validate or the policy denies (`invalid` -32602 / `denied` -32001,
  `approved_by:<user id>;<cause>`), as docs/security-model.md §4.1 already promised.
  `approval/claim` attests a rejection, withdrawal or expiry in the same transaction as
  the status change, and turns any decision on a request past its window into `expired`
  under the row lock. Requests nobody decides are closed as `expired` by the new
  `approval/expire_due`, which runs on each operator-console load and in the maintenance
  sweep; before, a request was marked expired only when an operator clicked Approve on
  it. Metrics count the new outcomes, and operator rejections count as denials.
- **The operator's token revoke changes MCP tokens only.** `/mcp-admin/token-revoke`
  passed the posted id straight to `tokens/revoke`, whose `record_update` is keyed by id
  alone, so an `mcp_operator` could set `status = "revoked"` on a record from any table
  (for example hide a community event). The page now looks the id up in
  `modules/mcp/mcp_token` (`tokens/find_by_id`) and revokes only a token it found; any
  other id changes nothing. `tokens/revoke` and `tokens/suspend` also name the
  `mcp_token` table.
- **Reusing any old refresh token revokes the grant, and grants have a maximum
  lifetime.** Only the refresh token from the immediately previous rotation was
  recognised as reuse: a token two or more rotations old got a plain `invalid_grant` and
  the grant stayed active. Someone holding a stolen refresh token could refresh twice,
  and the rightful client's stale token then revoked nothing. Every rotated-away refresh
  token is now recorded (new `mcp_refresh_retired` table, digests only, swept with the
  other maintenance tables), and presenting any of them revokes the whole grant. Rotation
  also slid the refresh expiry 30 days forward forever; a grant now ends
  `oauth.grant_max_lifetime_seconds` (new, default `7776000` = 90 days) after it was
  authorized, however often it is refreshed, and the client must re-authorize. The cap
  is counted from the grant's creation, so it also applies to existing grants: grants
  authorized more than 90 days before the upgrade stop refreshing.
- **Clients that keep sending an older revision in `MCP-Protocol-Version` are served.**
  OpenAI's MCP client sends `2024-11-05` in the header after the `initialize` handshake
  agreed on `2025-06-18`, and every such request was refused with 400
  "Unsupported protocol version" before authentication, so ChatGPT signed in but found no
  tools. The header values in the new `compatible_protocol_versions` config key
  (`2025-11-25`, `2025-03-26`, `2024-11-05`) are now answered as `2025-06-18`. `initialize`
  still never selects them, and they are not listed as supported.
- **Refused requests leave a trace.** The `/mcp` page logs every answer of HTTP 400 or
  above as `mcp.request_refused`, and a `tools/list` with no tools as
  `mcp.empty_tools_list`, with a log-safe summary (`helpers/rpc/request_summary`: method,
  protocol versions, `Mcp-Method` / `Mcp-Name`, whether a bearer was sent, user agent and
  the JSON-RPC error; never the token or the arguments). A client that was refused before
  authentication used to leave nothing on the instance.
- **ChatGPT can sign in through a Client ID Metadata Document.** ChatGPT's document
  (`https://chatgpt.com/oauth/client.json`) prefers `private_key_jwt` in
  `token_endpoint_auth_method` but lists `none` in `token_endpoint_auth_methods_supported`,
  and authenticates as a public client when the server supports only `none`. The
  authorization endpoint read only the preferred method and refused it with "Only public
  clients … are supported". A document is now a public client when either field allows
  `none`; a document that does not allow `none` is still refused.
- **Deleting the newest ledger entries is detected, and the docs no longer overclaim
  tamper-evidence.** Nothing recorded where the chain ended, so deleting the newest
  entries left a shorter chain that verified, and the next call continued from it with no
  gap. `ledger/append` now records the end of chain (`head_seq`, `head_hash` on
  `mcp_chain_lock`) in the same transaction as the entry and links the next entry to it;
  `verify_chain` and `verify_chain_recent` report a ledger that ends before or differs
  from it (new `queries/ledger/check_head`). This also catches the newest entry rewritten
  with a recomputed hash. The hash is still unkeyed and the recorded end is on the
  instance, so someone who can write both tables (instance admins, deploy rights, the
  admin API, other app code) can still rewrite the ledger undetected on the instance;
  `docs/security-model.md` §4.4–4.5 and §6, the README and the architecture docs now say
  so. Against them, keep the end of chain shown on the console's Ledger tab (and as
  `chain_head` in the ledger export) outside the instance and check it later with
  **Check checkpoint** (`verify_chain` `checkpoint_seq` / `checkpoint_hash`).
- **The operator console explains chain breaks correctly.** Every break that was not a
  fork was reported as "edited / backdated", including a deleted entry. Verification now
  returns a `kind` (`gap`, `linkage`, `integrity`, `truncated`, `head`, `checkpoint`,
  `version`), and the console says which: entries deleted (with the missing seqs), the
  preceding entry rewritten, an edited entry, the newest entries deleted, and so on.
- **Abuse auto-suspend revokes only the token that misbehaved.** Violations (unknown or
  disallowed tools, invalid arguments, policy denials, rate-limit hits, duplicate or
  excess approval requests) were counted per person, and at the threshold the token that
  made the *next* call was revoked. A narrowed token given to a less-trusted agent could
  make 20 bad calls and get the person's main token revoked for good while staying active
  itself. Violations are now counted per token (`abuse:<principal>:tok:<token id>:<slice>`),
  and `limits/enforce_abuse` suspends a token only when its own count reaches
  `abuse_threshold`; the person's other tokens and OAuth grants keep working. The
  `security/suspend` ledger entry names the revoked token (`subject_type: token`,
  `subject_id`, and `audit_json` with the count, threshold and window), and the
  `/mcp-admin` watchlist shows each token's own count.
- **The abuse window rolls.** `abuse_window_seconds` was a clock-aligned bucket that reset
  at every boundary, so 19 violations before it and 19 after never suspended. The count
  now covers the last `abuse_window_seconds`, summed from counters a tenth of the window
  long (`helpers/limits/abuse_window`, `queries/limits/abuse_counts`). Defaults are
  unchanged (20 in 300 s).
- **The rate limit is per token.** `rate_limit_per_min` was one bucket per person, so one
  chatty agent used up the budget of every other agent of that person, and each of their
  refused calls counted as a violation. Each token (or OAuth grant) now has its own
  bucket (scope `principal:<id>:token:<token id>`), on `tools/call` and provider
  `resources/read` alike. The default (60) is unchanged; it now applies per token.

### Security

- **Markdown pages protected by `authorization_policies` are no longer exposed.** With
  `resources.expose_markdown_pages` on, `resources/list` listed (title, description,
  public URL) and `resources/read` served the full source of every markdown page under
  an exposed prefix, including pages the website refuses through `authorization_policies`,
  to any caller — anonymous ones too while `oauth.challenge_initialize` is off. A page
  policy is evaluated for a website request, so the engine cannot evaluate it for an MCP
  caller; `queries/resources/page_allowed` now excludes every page that has a policy, for
  every caller, and `resources/read` answers it `-32002 Resource not found`. Serve
  restricted content to signed-in callers through the app's resource provider.

## [0.2.0] - 2026-10-23

Changes since 0.1.0. Entries marked **BREAKING** need action from apps upgrading from 0.1.0.

### Changed

- **BREAKING — accounts and access use the user module's RBAC.** The consoles resolve the
  signed-in user with `modules/user/helpers/current_profile` and gate pages with
  `can_do_or_unauthorized` (anonymous visitors are redirected to sign-in and returned).
  Access is two permissions — `mcp.tokens.manage` (`/mcp-tools`) and `mcp.admin`
  (`/mcp-admin`) — mapped to the roles `mcp_user` / `mcp_operator` in the app's
  `role_permissions` override; superadmins hold both. `admin_only` checks `mcp.admin` on
  the bearer principal via the new `modules/mcp/queries/principal/can`. The `mcp_access`
  table, the `MCP_ADMIN_USER_IDS` constant and the request-access flow
  (`POST /mcp-tools/request`) are removed; operators grant roles by email on the console.
  **Upgrading:** define the two roles in your permissions override, then grant
  `mcp_user` / `mcp_operator` to existing members (or rely on superadmin for operators).
- **BREAKING — a token works only while its user holds MCP access.** Every `/mcp` call
  re-checks `oauth.required_permission` (`mcp.tokens.manage`) and answers `401`
  (`permission_revoked`) without it; refresh answers `invalid_grant`. A role removed by
  any path (profile edit, another admin tool, user deletion) stops manual and OAuth
  tokens at once.
- **BREAKING — HTTP status and codes on `/mcp`.** Method-level JSON-RPC errors answer
  HTTP 200 so 2025-06-18 clients read the typed error instead of failing on the
  transport. Only `401` (authentication), `403` `insufficient_scope` (step-up), malformed
  requests (400 / 413) and the 2026-07-28 transport errors keep a non-200 status.
  - Rate limit: `-32004` (was `-32002`, which MCP defines as "resource not found"),
    with a `Retry-After` header and `error.data.retryAfter`.
  - Invalid arguments: a tool execution error (`result.isError: true`, the errors in
    the text and, for a tool without `output_schema`, in
    `structuredContent.validation_errors`) instead of `-32602` (MCP 2025-11-25, SEP-1303),
    so the model can correct its call.
  - Unknown tool, forbidden, access suspended, idempotency-key reuse (was 409), unknown
    method, unknown prompt and bad logging level: HTTP 200.
- **BREAKING — the `mcp_` prefix is reserved.** An app tool named `mcp_*`, or a manifest
  naming an `mcp_*` policy other than the built-in `mcp_authenticated`, is excluded at
  load; app policy files named `mcp_*` are never loaded. The tool linter reports both as
  errors.
- **BREAKING — unsupported `format` values are rejected.** An input-schema `format`
  other than `uuid`, `email`, `date` or `date-time` makes the manifest invalid (it was
  silently not enforced); the linter rule `format-unsupported` is now an error.
- **BREAKING — engine partials moved.** Apps calling any of these as
  `modules/mcp/commands/…` must update the path:
  - to `modules/mcp/helpers/…` (side-effect free): `config`,
    `rpc/{error,success,invalid_arguments_result}`, `identity/deny`, `execute/result_of`,
    `ledger/canonical`, `protocol/*`, `tasks/present`, `validate/json_schema`,
    `registry/{manifest_schema,validate_schema_node,lint_description}`,
    `resources/clean_entries` and
    `oauth/{append_params,error,parse_url,pkce_verify,random_secret,normalize_scope,public_https_url,redirect_uri_valid,redirect_uri_allowed}`;
  - to `modules/mcp/queries/…` (read-only): `registry/{build,build_prompts,load,resolve_tool}`,
    `ledger/{verify_chain,verify_chain_recent}`, `idempotency/lookup`,
    `identity/token_still_authorized`, `resources/provider` and `observability/metrics`.
- **Commands that write follow Build/Check/Execute.** `access/set_role`, `tokens/mint`,
  `oauth/register`, `oauth/revoke`, `oauth/issue_code`, `oauth/issue_tokens`,
  `approval/create`, `approval/claim`, `idempotency/store`, `limits/check` and
  `limits/note_violation` keep their path and return contract. Incomplete input now fails
  closed (`allowed: false`, `claimed: false`, no row written); `tokens/mint` with a blank
  `user_id` returns `{ error: 'invalid', errors }` instead of minting an unbound token.
  `ledger/append` stays single-step on purpose: attestation is never refused.
- **Dependencies are `core` and `user`.** `core` (^2.1.9) is now declared; the test app's
  `community` / `components` are dev dependencies only and are no longer pulled into
  consumers.
- **App-side MCP files live in `app/lib/mcp/`** (was `app/views/partials/mcp/`). Logical
  paths (`mcp/registry`, `mcp/tools/<name>/call`, `mcp/policies/<name>`, …) are
  unchanged, so existing apps keep working; the `tool` generator now writes to
  `app/lib/mcp/tools/`.
- **Docs are no longer shipped with the module.** They moved from `modules/mcp/docs/` to
  the repository's `docs/`.
- **Approved actions re-check the requesting token.** `mcp_pending_approval` stores the
  requester's `token_id`; on approval the token must still be active, allow the tool and,
  for a mutating tool, carry `mcp:write`, and the user must still hold MCP access. An
  OAuth grant must also still be renewable and bound to this server. Otherwise the
  approval fails with "Requester's access was revoked." Approvals queued before this
  change have no `token_id`; for them only the user's permission is re-checked.
- **Ledger rows record their hash format.** New `mcp_ledger.canonical_version` (1),
  included in the hashed payload; `ledger/canonical` picks the field list by version, so
  a later format change never breaks verification of older rows. Existing rows are
  verified as version 0.
- **Token labels name one agent.** `tokens/mint` refuses a label the person already uses
  on an active manual token (ignoring case; revoked and OAuth tokens do not count) with
  `{ error: "label_taken" }`, shown on `/mcp-tools`; a blank label gets a generated one
  (`mcp-client-` + 6 characters) instead of the shared `mcp-client`.
- **Fallback connection instructions** (used when the app has no instructions partial)
  are short and factual: no "call tools/list", no claim that descriptions are
  authoritative, no threat. They state that refused calls in a short time suspend the
  token, and mention documentation resources only when they are exposed.
- **Consoles.** `/mcp-admin` has left-sidebar navigation (still URL-driven and JS-free).
  Both consoles use a dark monospace theme with a local font stack, no inline styles, and
  CSS-only motion that respects `prefers-reduced-motion`. `/mcp-tools` says "access token"
  and "AI app that supports MCP" instead of "bearer token" and "MCP client", names the
  field "Name", and links back to the site.
- **Performance.** The tool registry is cached across requests and invalidated on deploy
  (the key includes the test-tool gate constants). Console metrics use exact server-side
  counts instead of a capped ledger scan. The effective config is built once per request.

### Added

- **Built-in OAuth 2.1 authorization server.** MCP clients connect without a hand-minted
  token: RFC 9728 / RFC 8414 metadata, `/oauth/authorize` with sign-in and consent,
  `/oauth/token` (authorization code + PKCE `S256`, rotating refresh tokens with reuse
  detection), Client ID Metadata Documents, Dynamic Client Registration and
  `/oauth/revoke`. Tokens are opaque, bound to the user, client, resource (`/mcp`) and a
  scope (`mcp:read`, `mcp:write` for mutating tools); a missing scope answers `403`
  `insufficient_scope`. `/oauth/token` requires `redirect_uri` when it was sent to
  `/oauth/authorize` (OAuth 2.1 §4.1.3). The opt-in `oauth.challenge_initialize` asks
  for sign-in on `initialize` and `server/discover`. See `docs/oauth.md`.
- **MCP `2026-07-28` support, negotiated per request.** A request is modern when
  `params._meta["io.modelcontextprotocol/protocolVersion"]` names it; everything else,
  and every `initialize` handshake, stays on `2025-06-18` unchanged.
  - The `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers must match the body
    (400, `-32020`; Base64-sentinel values are decoded first); an unsupported revision
    answers 400 `-32022` with `data.supported` and `data.requested`.
  - New `server/discover` (supported revisions, capabilities, instructions, server
    identity, cache hint). Every result carries `resultType`.
  - List results and `resources/read` carry `ttlMs` / `cacheScope` (`public` /
    `private`).
  - Methods the revision does not define (`ping`, `logging/setLevel`, unknown methods)
    answer 404 `-32601`; a missing resource answers `-32602`.
  - `initialize` advertises `_meta.supportedProtocolVersions`; `/mcp-health` lists
    `protocols_supported`.
- **Tasks extension (`io.modelcontextprotocol/tasks`).** For a modern client that
  declares the extension, an approval-gated `tools/call` answers with a `CreateTaskResult`
  (`resultType: "task"`). `tasks/get` returns `working`, then `completed` with the tool
  result, `failed` with the error the inline call would have returned (an expired
  approval is `-32005`), or `cancelled`. `tasks/cancel` withdraws a pending approval;
  `tasks/update` only acknowledges input responses, so an agent can never approve its
  own action. Tasks are self-scoped: an unknown or foreign task is `-32602`. A client
  that did not declare the extension gets 400 `-32021` and keeps using
  `mcp_approval_status`. New `mcp_pending_approval` columns `result_json` and
  `error_json`, and config `defaults.task_poll_interval_ms` (30000).
- **In-process tool call for code inside the app.** `modules/mcp/commands/execute/invoke`
  runs one tool call for a principal and agent the app already holds (for example an
  in-app assistant acting for a person) through the same steps as `tools/call` after
  authentication: tool resolution with `allowed_tools`, strict argument validation, the
  policy, the handler (mutating tools in a transaction with their ledger entry) and the
  ledger. It skips HTTP concerns (token, OAuth scope, rate limit, abuse counter,
  idempotency, Tasks); a `requires_approval` tool is refused. The answer is `{ result }`
  or `{ error: { code, message } }`, plus `outcome` and `request_id`.
  `modules/mcp/queries/registry/for_agent` lists the tools such an agent may use, in the
  `tools/list` shape.
- **Resources from the app, per caller.** A resource provider partial
  (`resources_partial`, default `mcp/resources`) answers `list`, `templates` and `read`
  for an authenticated caller and receives `principal` and `agent`. Its entries are added
  to `resources/list` (with its own `nextCursor` paging) and `resources/templates/list`;
  only the keys MCP defines are passed on, and the `mcp+page:` scheme is reserved. A
  provider read goes through the same controls as a tool call: auto-suspend, rate limit,
  the `mcp:read` scope and a ledger entry (URI hashed). A resource the caller may not
  read is "Resource not found", the same as a missing one. Anonymous callers and apps
  without the partial see only the markdown pages, as before.
- **Prompts know the caller.** The prompts partial and each prompt template receive
  `principal` and `agent` (nil without a bearer), and the template also receives
  `prompt`, the entry the partial returned, with any extra keys it set. An app can offer
  different prompts to different people, and one template can serve many prompts. A
  prompt the partial does not offer to this caller is unknown to `prompts/get`.
- **Tool `title`, `annotations` and `outputSchema` in `tools/list`.** A manifest may
  declare `title`, `annotations` (the four MCP behaviour hints, each boolean; anything
  else makes the manifest invalid) and `output_schema`, which is checked in output mode
  (object root, `"null"` allowed in type lists, depth limit
  `defaults.max_output_schema_depth`, default 8).
- **`agent.token_id` for tool handlers**, next to `id`, `client_id` and `allowed_tools`,
  so handlers can tell two tokens of one person apart. Approved actions also get the
  requesting agent's `client_id` and `token_id` (new `mcp_pending_approval` columns
  `requested_by_client_id` / `requested_by_token_id`).
- **`format: "date"`** in `input_schema`: `YYYY-MM-DD` that is a real calendar day
  (`2026-02-31` is rejected).
- **Principal-scoped tool discovery.** Config `tools_list_scope`: `open` (default) keeps
  public discovery; `principal` lists only the tools the caller's policy admits.
- **The tool-poisoning lint covers all model-read text**: every `description` and
  `title` in `input_schema` / `output_schema` and the tool `title` (non-fatal; listed in
  manifest warnings and the registry's `_lint`). The operator eval adds
  `surface/instructions_no_poison` and `surface/prompt_no_poison`.

### Removed

- Config keys that did nothing or misled: `endpoint_path` (the endpoint is always
  `/mcp`), `oauth.issuer` / `MCP_OAUTH_ISSUER` (while the constant is still set the
  built-in authorization server stays off and `mcp.config_retired_issuer` is logged),
  `oauth.audience` / `MCP_OAUTH_AUDIENCE`, `ledger.retention_days` and
  `defaults.timeout_ms`. The manifest `timeout_ms` field is accepted but reserved;
  handlers run without a time limit.

### Fixed

- **Ledger hash-chain fork under concurrency.** Two near-simultaneous appends could link
  to the same `prev_entry_hash`, forking the chain. `ledger/append` now serializes on a
  row lock of the new singleton `mcp_chain_lock` table; verified fork-free under 80
  concurrent appends.
- **Text with HTML entities no longer breaks tool calls or changes on the way.** Tool
  arguments containing `&quot;` failed with HTTP 500, and `&amp;` / `&lt;` reached the
  handler decoded. The same affected stored approval arguments, idempotent replays, the
  OAuth `state`, client metadata documents, `MCP_CONFIG` and console eval results. All
  now parse with `raw_text: true`.
- **An invalid bearer is answered with 401 on every method**, including `tools/list`,
  `prompts/list`, `resources/*` and `initialize`, with
  `WWW-Authenticate: … error="invalid_token"` (RFC 6750). Before, a revoked token saw an
  empty tool list instead of being asked to sign in again. Requests without a bearer stay
  open.
- **`GET` / `DELETE /mcp` answer 405 with `Allow: POST`** instead of 404, as the
  2025-06-18 transport requires.
- **Absolute URLs honour the real origin** (new `modules/mcp/queries/origin`): the RFC
  9728 resource identifier, the `resource_metadata` link, resource `public_url`s and the
  `/mcp-tools` connect command were wrong on plain http or a non-default port.
- **Console "Remove access" confirmation** said the member's tokens stay active; removal
  revokes them all.

### Security

- **Console forms check the form token.** The POST pages of `/mcp-tools` and
  `/mcp-admin` refuse a request without a valid `authenticity_token` with `403` and change
  nothing; the OAuth consent decision answers `400` and never redirects.
- **Authenticated pages send `Cache-Control: no-store`**, so the back-forward cache can
  no longer restore `/mcp-tools` with a freshly minted token on it.

### Development

Not shipped with the module.

- Tests are Vitest suites (`npm test`, strictly serial against one instance):
  `conformance`, `coverage` (multi-principal matrix), `eval`, `invoke`, `oauth`,
  `lint-tools`, and `portable`, a conformance suite that runs on any instance with the
  module and cleans up after itself. Shared harness in `tests/lib/`.
- Gated fixtures for the suites, never served in production: test tools
  (`MCP_ENABLE_TEST_TOOLS`), deliberately vulnerable tools (`MCP_ENABLE_VULN_TOOLS`) and
  migration-seeded users and tokens (`MCP_SEED_TEST_FIXTURES`), in `app/lib/mcp/tests/`.
- `agentic-eval/` drives a real LLM agent against the endpoint and grades it from the
  ledger and active probes, including a negative-control mode and a stored prompt
  injection scenario.
- CI runs the static checks (engine-decoupling guard, tool linter, `pos-cli check`) and
  the live suites on an ephemeral instance.

## [0.1.0] - 2026-07-24

Initial pre-release of the governed Model Context Protocol engine — a standalone
platformOS module that turns an instance into an MCP server whose tool calls are
typed, identity-bound, authorized, reversible, and attested.

### Added

- **Engine (Layer 1)** — JSON-RPC 2.0 transport at `POST /mcp` (protocol
  `2025-06-18`): `initialize`, `ping`, `tools/list`, `tools/call`, `resources/*`,
  `prompts/*`, `logging/setLevel`, plus the built-in `mcp_approval_status` tool.
- **Governance planes** — bearer identity bound to a real pOS user; strict
  JSON-Schema validation (no coercion); named-policy authorization (fail-closed, no
  implicit allow); per-principal fixed-window rate limiting; transaction-wrapped
  execution with rollback; idempotency keys; human-in-the-loop approval; a
  hash-chained attestation ledger with `verify_chain`.
- **Tool authoring (Layer 2)** — registry + per-tool manifest/handler/policy/prompt
  partials; a `pos-cli generate` scaffolder with `read` / `create` / `command` modes
  (command mode inherits the app command's validations and side-effects).
- **Operator console** (`/mcp-admin`) — hash-chain status, metrics, pending
  approvals, MCP access management, registered-tool view, and the tool-surface eval.
- **Discovery & health** — `GET /mcp-health` readiness probe and
  `GET /.well-known/oauth-protected-resource` (RFC 9728).
- **Test harnesses** (`tests/`) — `conformance.mjs` (full pipeline over
  HTTP + ledger asserts), `eval.mjs` (tool-surface regression), `lint-tools.mjs`
  (static author-boundary security linter). All CI-gateable and non-destructive.
- **Config** — new `defaults.approval_max_pending_per_principal` (default `3`).

### Security

Hardening from the pre-release security review:

- **Approval queue-flood protection** — a duplicate pending request (same principal +
  identical argument hash) now returns the existing handle instead of stacking a new
  one, and each principal is capped at `approval_max_pending_per_principal` non-expired
  pending approvals. Excess is refused (`queue_full`); both cases are attested
  (`approval_duplicate` / `approval_throttled`) and counted as violations.
- **Operator queue drain** — `POST /mcp-admin/reject-principal` bulk-rejects every
  pending approval for one principal in a single action (bounded), complementing the
  inflow cap above.
- **Token kill-switch** — `POST /mcp-admin/token-revoke` lets an operator revoke any
  bearer token by id; the next request carrying it fails authentication. Idempotent;
  never exposes the token digest.
- **`logging/setLevel` validation** — the requested level is validated against the
  eight RFC 5424 levels; an unknown level is rejected with `-32602` instead of being
  silently accepted.
- **Layer-2 tool input hardening** — the demo event tools reject `javascript:` / `data:`
  link schemes via pattern and bound the event name to the underlying command's real
  limit (35), so the tool schema can no longer accept input the command rejects.

### Fixed

- **Resource read no longer leaks rendered HTML** — `resources/read` dropped its
  `page.html_content` fallback; a markdown resource with no source text now returns
  `-32002 Resource not found` instead of serving the page's rendered HTML mislabeled
  as `text/markdown`.

### Console

- **Tabbed operator console** — Overview · Approvals · Tokens & access · Ledger ·
  Tools & config, with no scroll-jump on switch and tab persistence across reloads.
- **Active-token table with an abuse watchlist** — per-principal violation counts and
  one-click revoke.
- **Ledger tooling** — security-lens quick filters, a filter form, throttle/dup
  metrics, a config viewer, and a paginated JSON export
  (`GET /mcp-admin/ledger-export.json`, honors active filters, capped with an explicit
  `capped` flag).

[0.3.0]: https://example.com/compare/v0.2.0...v0.3.0
[0.2.0]: https://example.com/compare/v0.1.0...v0.2.0
[0.1.0]: https://example.com/releases/tag/v0.1.0
