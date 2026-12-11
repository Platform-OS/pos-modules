# Security Model

**Scope.** The trust boundary of pos-module-mcp — how the module decides *who* is calling (identity), *whether* they may act (authorization), and how it produces a *hash-chained record* of what happened (ledger). This document is the normative companion to the spec: it grounds each guarantee in the shipped engine (`modules/mcp/public/lib/commands/`) and states — honestly — where a guarantee ends.

- Per-command reference: [`engine-commands-architecture.md`](./engine-commands-architecture.md)
- End-to-end request lifecycle + all exit paths: [`request-flow.md`](./request-flow.md)
- Normative spec sections cited inline: [`pos-module-mcp-spec.md`](./pos-module-mcp-spec.md) §6 (ledger), §9 (identity), §12 (authorization/limits), §13 (transport/errors)

---

## 1. Threat model & trust boundary

An MCP server hands a language model a set of real, side-effecting tools. The adversary we defend against is **a capable-but-untrusted agent** (and a compromised or prompt-injected one) that will:

- send malformed, oversized, or hostile JSON-RPC;
- present missing / forged / stale / revoked credentials;
- try to act **above its principal's authority**, or **as another principal**;
- flood the endpoint or the human-approval queue;
- attempt to make the audit trail lie (skip, edit, reorder, or backdate entries).

The module's job is to make each of those either **impossible** or **detectable and attested**, and to do so **fail-closed** — no default-permit, default-accept, or default-serve path anywhere.

**What is inside the boundary:** the `/mcp` endpoint, identity resolution, schema validation, per-tool authorization, rate/abuse limits, the human-approval gate, transaction-wrapped execution, and the attestation ledger.

**What is *not* claimed** (honest boundaries, expanded in §6): the module does not defend against the **instance owner / direct database access** — an actor with the platform admin API, deploy rights or the DB can alter any table. On its own the ledger does **not** detect a deliberate rewrite by that actor: the hash has no key and the chain's recorded end lives on the instance, so they can recompute both (§4.5). Detection against them needs a copy of the end of chain kept **outside** the instance (a checkpoint). It also cannot undo **external** side effects a tool caused (an email sent, a third-party charge) — only platformOS-transactional state rolls back.

---

## 2. Identity plane (spec §9; task-1.3)

> *Who is calling, and with what authority?* The core risk is the **confused deputy**: a standing credential that lets an agent act with more authority than the human behind it.

### 2.1 Token model

Identity is a **bearer token bound to a real platformOS user**, from one of two sources in the same `mcp_token` table: a **manual** token the user mints at `/mcp-tools` (no expiry, all scopes), or an **OAuth** token issued by the built-in authorization server (short-lived, bound to one client, one resource and a scope set; see [oauth.md](oauth.md)). The `mcp_token` row stores:

| property | meaning |
|---|---|
| `user_id` | the pOS user this bearer acts as — **the principal** |
| `token_digest` | `sha256(raw token)`, hex — the **raw token is shown once and never stored** |
| `label` | human/agent name shown in the ledger + operator UI |
| `status` | `active` \| `revoked` (the central kill switch) |
| `kind`, `client_id`, `scope`, `resource`, `expires_at` | OAuth tokens only: grant metadata checked on every call |
| `allowed_tools` | optional per-token narrowing — intersects the served set, **never widens** (§6.2) |
| `last_used_at` | best-effort recency stamp (throttled ≤1 write/min; not on the hot read path) |

Because only the **digest** is persisted, a database read cannot recover a usable credential. Revoking a token (`status → revoked`) takes effect on the **next** call — a central, immediate kill switch. Operators can revoke any token from `/mcp-admin?tab=tokens`; the page revokes an id only after finding it in the `mcp_token` table, so an id from another table changes nothing.

### 2.2 Resolution — fail-closed cascade (`identity/resolve_principal`)

Every `tools/call` resolves identity first. The cascade is fail-closed; each failure returns a distinct, stable machine `reason` (recorded, never sent verbatim on the wire):

1. no / malformed `Authorization: Bearer` → `401`, `missing_token` / `empty_token`, with `WWW-Authenticate`
2. digest not found → `401`, `unknown_token`
3. token `status != active` → `401`, `token_revoked`
4. token not bound to a user → `401`, `token_unbound`
5. OAuth token past `expires_at` → `401`, `token_expired`; bound to another resource → `401`, `wrong_audience`
6. the user no longer holds `mcp.tokens.manage` (role removed by any path) → `401`, `permission_revoked`
7. success → `{ principal, agent, delegation_mode: 'direct', token_id, token_kind, scopes }`

**Pre-auth failures are not ledgered.** A request with no accountable identity (bad/missing/revoked token) is written to the **platform log only**, never the hash-chained ledger — so anonymous probes cannot spam or grow the tamper-evident chain (a DoS / integrity-noise vector). Every gate *after* identity has an accountable principal and **does** attest.

### 2.3 Delegation — the authoritative subject

The contract carries a `delegation_mode`:

- **`direct`** (v1): the agent acts *as* the user; principal = agent-subject = that user.
- **`on_behalf_of`** (contract reserved): the authoritative subject for authorization is **`principal` (the human)**, never the agent (§9.4). A buyer's agent inherits the buyer's scope, never its own. This is enforced at the authorization step (§3), not merely labelled.

Keeping the agent/principal split in the contract from v1 means `on_behalf_of` can be added without changing callers.

### 2.4 OAuth resource-server posture (RFC 9728)

The module is an OAuth **protected resource**. On a `401` it emits `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp"` — the path-inserted URL, because RFC 9728 §3.1 builds it from the *resource's* path and this resource is `https://<host>/mcp`. The URL is derived in one place, `queries/oauth/resource_metadata_url`, and used by the `401` (`identity/resolve_principal`) and by both `insufficient_scope` `403`s (`rpc/tools_call`, `resources/read_provided`), so the three challenges cannot drift apart. The document is served at that address (`views/pages/well-known-oauth-protected-resource-mcp.liquid`) and at the root one (`well-known-oauth-protected-resource.liquid`) for clients that only ask there. Both advertise:

- `resource` — the per-instance resource identifier (`https://<host>/mcp`), so multi-tenant instances are distinguishable (§15);
- `resource_name`, `bearer_methods_supported: ["header"]`;
- `scopes_supported` — `mcp:read`, `mcp:write`;
- `authorization_servers` — this instance, while the built-in authorization server is enabled ([oauth.md](oauth.md)).

Tokens are opaque and instance-issued, so no JWT signing keys are required. An external authorization server is not supported yet.

### 2.5 Least-leakage on denial (`identity/deny`)

Denials separate two strings: the **wire message** (generic, caller-safe — `"Authorization required"`, `"Invalid token"`, `"Forbidden"`) and the **ledger `reason`** (a precise, stable machine code). The wire never carries policy internals, token internals, or which specific check failed. `error` envelopes (§5) carry only caller-safe `message` + `data`.

**Identity invariants (verified by the conformance suite):** no anonymous execution · every call maps to a real user · no credential recoverable from storage · the agent is never authorized as itself in `on_behalf_of` · no token internals leak on denial.

---

## 3. Authorization plane (spec §12; task-1.6)

Between identity and action sits `authorize/evaluate` — the per-call, per-tool semantic control. The app declares a **named policy** per tool (`authorization_policy` in the manifest, resolved under `config.policy_prefix`, default `mcp/policies`). The policy receives `principal, agent, arguments, tool, delegation_mode` and returns a boolean or `{ allow, reason }`.

- **No implicit allow (§12.2):** a manifest with a blank/missing `authorization_policy` fails meta-validation and is **excluded from the registry** — there is no default-permit path.
- **Fail-closed:** a policy that does not affirmatively allow is a deny.
- **User-module RBAC, not domain-coupled:** the built-in policies read user-module permissions, *not* a business module's roles. `admin_only` checks that the principal holds `mcp.admin` (role `mcp_operator`, or superadmin) via `modules/mcp/queries/principal/can`; `members_can_write` / `public_read` require only an authenticated principal.

Every decision (`allow`/`deny`/`not_applicable`) and its `reason` are recorded on the ledger entry.

---

## 4. Ledger plane — hash-chained attestation (spec §6; task-1.7)

> *A record of what actually happened that MCP users and agents cannot rewrite, and that shows changes made to its table alone. Rewrites by someone who can write every table are shown only against a checkpoint kept outside the instance (§4.5).*

### 4.1 What is recorded, and when

`ledger/append` writes **one row per governed request outcome** — success **and** denial, validation failure, rate-limit, rollback, pending-approval. It runs on **every post-authentication termination**. Each row (table `mcp_ledger`) carries: `seq`, `occurred_at`, `method`, `tool_name`/`version`, `client_id`/`agent_id`/`principal_id`, `delegation_mode`, `input_sha256` + `input_bytes`, `authz_policy`/`decision`/`reason`, `execution_outcome`, `error_code`, `duration_ms`, `subject_type`/`subject_id`, `idempotency_key`, `request_id`, `audit_json`, and the chain fields `prev_entry_hash` + `entry_hash`.

**Approval-gated requests** are ledgered from request to end. The request writes `pending_approval`; how it ended is a second entry with the same `request_id`, so the ledger alone answers "what happened to this request?" — never only the editable `mcp_pending_approval` row. `authz_reason` names who decided:

| How it ended | `execution_outcome` | `authz_decision` | `authz_reason` | Written by |
|---|---|---|---|---|
| Approved, ran | `success` | `allow` | `approved_by:<user id>` | `approval/execute` (inside the action's transaction) |
| Approved, rolled back | `rolled_back` (`-32003`) | `allow` | `approved_by:<user id>` | `approval/execute` |
| Approved, refused at execution | `invalid` (`-32602`) or `denied` (`-32001`) — what the inline call would record at the same gate | `not_applicable` / `deny` | `approved_by:<user id>;<cause>` — `unknown_tool`, `invalid_arguments`, the credential check's reason (`token_revoked`, `permission_revoked`, …) or the policy's reason | `approval/execute` |
| Operator rejected | `rejected` | `deny` | `rejected_by:<user id>` | `approval/claim` |
| Operator bulk-rejected the principal's queue | `rejected` | `deny` | `bulk_rejected_by:<user id>` | `approval/claim` |
| Requester withdrew (`tasks/cancel`) | `cancelled` | `not_applicable` | `cancelled_by:requester` | `approval/claim` |
| Window closed with no decision | `expired` | `not_applicable` | `expired` | `approval/claim` |

A decision that ends the request is attested inside the same transaction as the row's status change (`approval/claim`): if the append fails, the row stays `pending`. A request past its window becomes `expired` whatever decision arrives, under the row lock. Requests nobody decides are closed by `approval/expire_due`, run on every operator-console load and by the periodic maintenance sweep, so an expiry is ledgered even if no operator acts on it; until one of those runs, a lapsed request has only its `pending_approval` entry (`tasks/get` already reports it as expired).

Other operator actions (role changes, token revokes, OAuth grants) are not yet ledgered.

### 4.2 Privacy posture — what is hashed vs. plaintext

- **Raw tool arguments are NEVER stored.** Only `input_sha256` (the hash of the canonical arguments) + `input_bytes`. So the ledger proves *which* arguments were used (anyone can recompute the hash from a candidate input) without retaining their content.
- **Everything else is plaintext** — tool name, principal, outcome, timings — so the ledger is *readable* by operators and auditors without a key.
- **`audit_json`** carries **only** the manifest-declared, non-sensitive `audit_fields`. A tool author opts specific fields in; nothing else from the arguments reaches the ledger. (The tool linter flags PII in `audit_fields`.)

**PII invariant:** no PII beyond declared `audit_fields`; arguments live only as a digest.

### 4.3 The hash chain

Each entry commits to all prior entries:

```
entry_hash = sha256( canonical(payload) || prev_entry_hash )
```

- **`ledger/canonical` is the single source of truth** for serialization: a fixed key order (strings then integers), every key always emitted (absent → `null`), and explicit per-type coercion so `"84"` and `84` serialize identically. Both `append` (hashing a fresh entry) and `verify_chain` (re-hashing a row read back from the DB as strings) call it, so the hash is reproducible across a DB round-trip. Without this shared serializer, reading the row back would produce false chain breaks.
- **`occurred_at` is stored as an ISO-8601 UTC string, not a datetime column** — on purpose: the datetime type reformats on read (`…:03Z` → `…:03.000Z`), which would break the chain; a string round-trips byte-exact and still sorts chronologically.
- The first entry links to 64 zeros (genesis).

### 4.4 Verification (`ledger/verify_chain`, `verify_chain_recent`)

`verify_chain` walks every entry in creation order (id ASC) and checks, returning the **first** break:

1. **linkage** — `entry.prev_entry_hash` equals the previous entry's `entry_hash`. When the `seq` also jumps, the entries in between were deleted, and the console says so;
2. **integrity** — `sha256(canonical(payload) || prev_entry_hash) == entry_hash`;
3. **end of chain** — the last entry is the one `ledger/append` recorded as the end. `append` writes the newest entry's `seq` and `entry_hash` (`head_seq`, `head_hash`) to the `mcp_chain_lock` row in the same transaction as the entry, and links the next entry to that recorded end, not to whatever row is last. Without this check, deleting the newest entries left a shorter chain that still linked up, and the next append continued from it without a gap;
4. **checkpoint** (optional, full walk only) — the entry at `checkpoint_seq` still has `checkpoint_hash` (see §4.5).

A change made **to the ledger table alone** (an edit, a reorder, a deleted entry anywhere including the newest ones, an entry rewritten with its hash recomputed, a fork) breaks one of 1–3. A tamper anywhere invalidates every later entry, so the earliest break is sufficient. `verify_chain_recent` is the bounded tail check (default 200) the operator console runs per load so dashboard cost doesn't grow with the ledger — checks 1–3, verifying from genesis if the window contains it, else anchoring on the oldest fetched row (a concurrency fork, a deleted newest entry and a rewritten newest entry are all at the end, inside the window). An older edit needs the full walk (`?verify=full`).

What the checks do **not** catch is in §4.5.

### 4.5 Immutability — the honest model

What holds depends on who makes the change, and it is important to be precise about each case:

1. **Append-only by construction.** The module has **no code path that updates or deletes a ledger entry** — the `ledger/` GraphQL ops are create + reads only. (The `record_update`s in `ledger/` target the separate `mcp_chain_lock` row — the mutex token and the recorded end of chain — never an entry.) Through the MCP surface, entries can only be appended: no MCP user or agent has a path that changes or deletes one.

   "Append-only" is a property of **this module's code**, not of the platform. platformOS has no per-table permissions for Liquid, so any other app code or module on the instance, and anyone with deploy rights or the admin API, can write `mcp_ledger` and `mcp_chain_lock`.

2. **Detection of changes to the ledger table alone.** An actor who changes `mcp_ledger` out of band — the admin API, a direct DB write, a backup edit, another module's code — and leaves `mcp_chain_lock` alone is detected by the checks in §4.4: an edited field, a deleted entry (also the newest ones), an entry rewritten with a recomputed hash. The coverage suite asserts each case and that the chain verifies again after an exact restore.

3. **No detection, on the instance, of a deliberate rewrite of both tables.** The hash has **no key**: `entry_hash` is a plain SHA-256 over a serialization the module publishes (`helpers/ledger/canonical`), so anyone who can write the tables can rewrite an entry and recompute its hash and every later one. The recorded end of chain is a row on the same instance, so they can rewrite it too. After that, checks 1–3 pass. A key would not change this: platformOS has nowhere to keep a secret that the instance owner, deploy rights or other app code cannot read (constants are readable by all Liquid on the instance), so a keyed hash would add no protection against the people able to make the change.

   **What closes the gap is a checkpoint kept outside the instance.** The console's Ledger tab shows the recorded end of chain (`seq` + `entry_hash`), and the ledger export includes it as `chain_head`. Copy it somewhere the instance's admins cannot change (an archive, a ticket, a notary). Later, **Check checkpoint** (`/mcp-admin?tab=ledger&checkpoint_seq=…&checkpoint_hash=…`) walks the full chain and fails if the entry at that seq is gone or has a different hash, which is the case after any rewrite or deletion of it or of an earlier entry. Entries written **after** the newest checkpoint are not covered by it.

So the operative guarantee is: **append-only to MCP users, agents and the module's own code paths; changes to the ledger table alone are detected; a deliberate rewrite by someone who can write every table (instance admins, anyone with deploy rights or the admin API) is detected only for entries up to a checkpoint kept outside the instance.** For an audit log, those people are the main adversary: do not treat `verify_chain` passing on its own as evidence against them.

### 4.6 Atomicity with mutations (§4.3, exercised in task-2)

For a **mutating** tool, `ledger/append` runs **inside the same `{% transaction %}`** as the handler and the idempotency record. On success all three commit together; on handler failure *or* a failed append, the whole transaction rolls back and a `rolled_back` outcome is attested **outside** the transaction. Consequences: an action can never commit without its attestation, an attestation can never exist without its action, and a rolled-back call leaves no partial state and no idempotency record (so a genuine retry re-executes).

### 4.7 Concurrency safety

Appends serialize on a singleton `mcp_chain_lock` row: inside the append transaction the writer `record_update`s the lock with a fresh unique token *before* reading the recorded end of chain (§4.4), which takes a Postgres row-write-lock held until commit — so two concurrent appends cannot both read the same tail and fork the chain. platformOS Liquid has no advisory lock / unique-index / CAS primitive; the mutex row is the available serialization mechanism. Verified fork-free under concurrent load.

**Ledger invariants:** every post-auth outcome attested · arguments hashed never stored · canonical hashing deterministic across DB round-trip · chain detects an edit/reorder/backdate/fork/deletion made to the ledger table alone · a rewrite of both tables is detected only against an external checkpoint · append atomic with its mutation.

---

## 5. Transport plane (spec §13; task-1.2)

`rpc/dispatch` is the single entry behind `POST /mcp`. Before any routing it enforces the transport contract, fail-closed:

- **Size cap first:** a body over `max_input_bytes` (default 65536) → `413 / -32600 "Request too large"`, before parsing.
- **Envelope validation:** `jsonrpc` (if present) must be exactly `"2.0"`; a missing `method` is `-32600`. Unknown / unimplemented method → `-32601`. Notifications (`notifications/*`) → `202`, no body.
- **HTTP status:** a malformed request (envelope, size, legacy header desync) is a 4xx, as the 2025-06-18 transport allows. A method-level JSON-RPC error is **HTTP 200**: a 2025-06-18 client treats any other non-2xx answer as a transport failure and never reads the typed error. The exceptions are the ones the specs define at the HTTP level: `401` (authentication) and `403` `insufficient_scope` (step-up), plus the modern-only (`2026-07-28`) transport errors in [spec-2026-07-28-gap.md](spec-2026-07-28-gap.md).
- **No lying surface:** a method the server does not implement returns `-32601`, never a partial/faked result.

**Error hygiene (`rpc/error`):** every error envelope is built in one place; messages are stable, caller-safe strings — never a stack trace, GraphQL text, or schema/policy internal. Machine-readable context (e.g. `validation_errors`) travels in `data`, also caller-safe.

**Documented platform caveat:** the JSON-RPC parse-error code `-32700` is unreachable — platformOS parses the request body into `context.params` *before* the page runs, so a malformed JSON body is rejected by the platform (HTTP 415) pre-dispatch. The achievable guarantee, asserted by the suite, is: malformed input is rejected with a 4xx, never accepted, never 5xx, never leaks internals.

### Error-code taxonomy

| code | HTTP | meaning |
|---|---|---|
| `-32600` | 400 / 413 | invalid request / oversized envelope |
| `-32601` | 200 (legacy) / 404 (modern) | method not found |
| `-32602` | 200 | invalid params / unknown tool / idempotency-key reuse |
| `-32001` | 401 | authentication required / invalid token |
| `-32001` | 403 | insufficient scope (with `WWW-Authenticate … error="insufficient_scope"`) |
| `-32001` | 200 | forbidden by policy / access suspended |
| `-32002` | 200 | resource not found (legacy; modern requests get `-32602`) |
| `-32004` | 200 | rate limit exceeded; `Retry-After` header and `error.data.retryAfter` (seconds) |
| `-32005` | — | approval expired (Tasks `failed` error, never a direct response) |
| `-32020` / `-32021` / `-32022` | 400 | modern only: header mismatch / missing client capability / unsupported protocol version |

Not protocol errors (HTTP 200, `result.isError: true`): **argument-schema violations** (`structuredContent.validation_errors`, so the model can correct its call — MCP 2025-11-25, SEP-1303), a handler business error, a **result that does not conform to the tool's `output_schema`** (never served; ledgered as `-32603`, logged as `mcp.output_schema_mismatch`), and a **rolled-back mutation** (ledgered as `-32003`).

---

## 6. Honest boundaries

What this security model deliberately does **not** claim:

- **The instance owner is trusted.** Anyone with the platform admin API, deploy rights or direct DB access, and any other code on the instance, can alter any table, including `mcp_ledger` and `mcp_chain_lock`. `verify_chain` does **not** detect a deliberate rewrite by that actor (the hash is unkeyed and the recorded end of chain is on the instance, §4.5); it detects it only for entries up to an end-of-chain checkpoint the operator copied outside the instance. Automatic external anchoring (pushing the end of chain to a notary) is out of scope for v1.
- **External side effects are not transactional.** platformOS rolls back *its* state on failure; it cannot recall an email a tool already sent or a third-party charge it already made. Tool authors must design idempotent, retry-safe handlers for externally-visible effects.
- **`-32700` is unreachable** (see §5) — a platform pre-dispatch behavior, not an engine gap.
- **MCP Apps visibility is not an access control.** An app-only tool (manifest `ui.visibility: ["app"]`) is kept out of the in-app agent's list and the in-process `invoke`, and offered over MCP only to clients that declared the MCP Apps extension (`helpers/protocol/apps_client`). But a host forwards a card's call as an ordinary `tools/call`, indistinguishable from the model's, and a client can declare the extension without showing cards. Its authorization policy, approval gate, scopes, rate limits and ledger are what protect it; decisions only a person may make need their own check (see [mcp-apps.md](./mcp-apps.md#what-visibility-does-not-protect)).
- **LLM tool-*selection* is not a module concern.** The module never calls an LLM (§2); tool-description quality is guarded statically (the description linter + the eval harness), but whether a model *chooses* the right tool is measured by the external eval runner, not enforced here.

---

## 7. Cross-reference index

| Plane | Commands | Spec | Tasks |
|---|---|---|---|
| Transport | `rpc/dispatch`, `rpc/error`/`success` | §13 | 1.2 |
| Identity | `identity/resolve_principal`, `identity/deny`, `tokens/mint`, well-known doc | §9, RFC 9728 | 1.3 |
| Authorization | `authorize/evaluate`, `access/*` | §12.2 | 1.6 |
| Availability | `limits/check`, `note_violation`, `enforce_abuse` | §12.4 | 1.6 |
| Ledger | `ledger/append`, `canonical`, `verify_chain`, `verify_chain_recent` | §6.1 | 1.7 |

All invariants above are exercised by `tests/conformance.test.mjs` (transport, identity, validation, execution, adversarial, ledger) and `tests/coverage.test.mjs` (authorization deny, commit/rollback, idempotency, approval, abuse, ledger tamper-evidence, web-console) — Vitest suites that gate CI.
