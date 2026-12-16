# Serialize concurrent keyed retries on a per-key lock, not the ledger mutex

## Context and Problem Statement

`commands/rpc/tools_call` step 8/9 opens a transaction for a mutating tool and, when the call carries a
client-supplied idempotency key, calls `commands/ledger/mutex` as the first operation in it. That takes a
Postgres row-write lock on the single `mcp_chain_lock` row and holds it until the transaction commits —
so for the whole duration of the tool handler.

It is there for a real reason. The idempotency lookup at step 7 is not atomic with execution, so two
in-flight retries of one key can both miss it and both execute. Taking a lock they both contend on and
looking again makes the loser block until the winner commits, and then find the winner's committed replay
record instead of running the handler a second time.

The problem is which lock it takes. `mcp_chain_lock` is the mutex **every** ledger append serializes on,
and every tool call and resource read appends. So while one principal's keyed mutating handler runs — a
generator tool takes seconds — every other principal's call waits to attest. During the load incident of
2026-12-05 on the shared `ps-01-platformos.com` stack, platformOS devops measured open transactions up to
11.6 s and the `record_update` on that row going from 2.0 ms to 667 ms, with 35 requests returning 504.

Two constraints shape the options:

* **The platform offers no mutual exclusion but a row write.** platformOS Liquid has no advisory lock, no
  unique index and no compare-and-set, and `{% transaction %}` is a plain READ COMMITTED Rails
  transaction. This is why `mcp_chain_lock` exists at all, and why "add a unique constraint on (key,
  principal, tool)" — the usual answer — is not available.
* **The handler's mutation, its idempotency record and its ledger entry must commit or roll back
  together** (spec §11.1, §4.3): an action cannot exist without its attestation, and a retried call must
  not find a replay record for a mutation that rolled back. Any option that moves execution outside the
  transaction gives that up.

## Considered Options

* Keep the ledger mutex (status quo)
* Claim first, execute outside the transaction
* Lock a per-principal row
* Lock a per-key row

## Decision Outcome

Chosen option: **"Lock a per-key row"** — a `mcp_idem_lock` table holding one row per (key, principal,
tool), found-or-created outside the transaction and UPDATEd as the first operation inside it, exactly as
`ledger/append` treats `mcp_chain_lock`. Concurrent retries of one key still serialize against each
other, which is the whole requirement, and nothing else in the instance waits for them.

**Implemented** (TASK-222): `public/schema/mcp_idem_lock.yml`, `graphql/idempotency/lock_{find,create,bump,sweep}`,
`commands/idempotency/lock_row` (find-or-create, outside the transaction) and `commands/idempotency/lock_take`
(the locking UPDATE, inside it), called from `rpc/tools_call` step 8/9. The scope of a lock is
`sha256(key | principal_id | tool_name)`.

Measured on a consuming instance, four parallel calls to a mutating idempotent tool of ~450 ms:

| | before | after |
|---|---|---|
| 4 calls, no idempotency key (control) | 1824 ms | 1825 ms |
| 4 calls, 4 DIFFERENT keys | **4253 ms** | **2032 ms** |

Before the change the keyed arm cost 2.3x the unkeyed control — four calls serialised one behind another
on the shared mutex. After it, 11% more than the control, which is the extra lookup and replay record a
keyed call legitimately pays for. The concurrent same-key case still executes exactly once.

### Consequences

* The ledger mutex goes back to being held only for the append itself, at the end of the transaction,
  which is the hold it was designed for.
* **Lock ordering becomes key-lock, then ledger-mutex, and always in that order** — the key lock is the
  first operation in the transaction and `ledger/append` is the last. There is no cycle, so no deadlock.
  A future change that appends to the ledger in the middle of a handler would break that and must not.
* A bootstrap race can create two lock rows for one key. All callers lock the **lowest-id** row for that
  key, so they converge on one, the same way `ledger/append` tolerates two chain-lock rows. Verified by
  inserting a duplicate row for a live scope: `lock_row` kept returning the lower id.
* `mcp_idem_lock` rows are swept by `commands/maintenance/sweep`, next to `idempotency/sweep`. Their
  `expires_at` is the idempotency window **plus an hour**, so a row is never reclaimed while a retry could
  still need to block on it — and a retry arriving after that finds no replay record either, so
  re-execution is already the defined behaviour.
* **If no lock row can be established, `tools_call` falls back to the ledger mutex** rather than running
  unprotected. A slow call is better than a duplicated write.
* The hold is still the handler's duration, now on a row only that key's retries contend for. Releasing
  it earlier would mean executing outside the transaction that keeps the mutation, its replay record and
  its ledger entry atomic, which is the trade this ADR rejects below.

## Pros and Cons of the Options

### Keep the ledger mutex

* Good, because it is correct, and correctness here is subtle: it is the only option in this list that is
  already proven in production.
* Good, because it needs no new table, migration or sweep.
* Bad, because one principal's slow handler stalls every other principal's attestation, instance-wide.
* Bad, because it holds a transaction open for the handler's duration, which Postgres pays for in bloat
  and blocked vacuum as well as in waiting.

### Claim first, execute outside the transaction

Write an "in flight" idempotency row, then execute with no lock held; a concurrent retry that sees the
in-flight row returns "in progress" rather than executing.

* Good, because no lock is held across the handler at all.
* Bad, because preventing two racers from both writing the claim needs uniqueness, and the platform has
  none — so without a lock to serialize the claim, both execute, which is the bug this is meant to stop.
* Bad, because the mutation would no longer commit with its attestation and replay record. That invariant
  is load-bearing and this option trades it away for latency.

### Lock a per-principal row

Bump the caller's own `mcp_token` row (the technique `tokens/claim_lock` already uses), so keyed mutating
calls serialize per principal rather than instance-wide.

* Good, because it needs no new table and no migration.
* Good, because a keyed retry is by definition the same principal, so it is sufficient for the race.
* Bad, because a principal is not always a token row — delegation modes resolve principals that have no
  row of their own to lock, so there is no row guaranteed to exist for every caller.
* Bad, because it serializes a principal's unrelated concurrent calls, which the per-key option does not.

### Lock a per-key row

* Good, because it serializes exactly the calls that race — the retries of one key — and nothing else.
* Good, because it reuses a technique already in the engine, including its min-id convergence, rather
  than inventing a second concurrency mechanism to reason about.
* Good, because it keeps the one-transaction invariant untouched: only which row is locked changes.
* Bad, because it adds a table, a migration and a sweep, and the rows are pure overhead.
* Bad, because it still holds a transaction open for the handler's duration — narrower blast radius, same
  long transaction. Fixing that as well means giving up the atomic attestation, which this does not.
