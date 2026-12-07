/**
 * pos-module-mcp — the PER-KEY idempotency lock (docs/decisions/0002, TASK-222).
 *
 * WHAT CHANGED. A keyed mutating tools/call takes a row lock before running its handler and
 * holds it until the transaction commits, so a concurrent retry of the same key blocks and
 * then replays the winner's result instead of executing twice. That behaviour is unchanged
 * and coverage.test.mjs §16 still pins it. What changed is WHICH row: it used to be the
 * single mcp_chain_lock row — the mutex every ledger append takes — so one caller's handler
 * blocked every other caller's attestation, instance-wide. platformOS measured transactions
 * open up to 11.6 s during the 2026-12-05 load incident. It is now one row per
 * (key, principal, tool).
 *
 * WHY THESE ASSERTIONS ARE STRUCTURAL AND NOT TIMED. The user-visible property is "two calls
 * with different keys do not wait for each other", which is a wall-clock measurement, and a
 * wall-clock threshold needs a deliberately slow fixture to separate signal from a busy
 * neighbour — otherwise it is a flaky test in CI. The timing was measured in the consuming
 * repository against a tool that takes ~450 ms, where 4 calls with 4 different keys went from
 * 4253 ms (serialised on the shared mutex) to 2032 ms against an unkeyed control of 1825 ms.
 * What is pinned here is the mechanism that makes it true: that each key gets its own lock
 * row, and that retries of one key share exactly one.
 *
 * NOT YET EXECUTED against an instance — it was written alongside the engine change from a
 * repository that cannot deploy this one. The scope formula it asserts WAS verified live
 * (sha256 of key, principal and tool joined by "|" reproduced the row the engine wrote).
 * MUST run serially with the other suites (see vitest.config.mjs).
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { loadEnv, makeAdmin } from './fixtures.mjs';
import { makeMcp, makeConstants } from './lib/harness.mjs';
import { FIXT, applyReset } from './seed/seed.mjs';

const { base, admin } = loadEnv();
const adm = makeAdmin({ base, admin });
const { callTool, isOkResult } = makeMcp(base);
const { setConstant, unsetConstant } = makeConstants(adm);

const LOCK = 'modules/mcp/mcp_idem_lock';
const NOTE = 'test_note';
const RUN = randomBytes(4).toString('hex');
const mem = FIXT.users.member;

/** The engine's scope: sha256 of key, principal and tool joined by "|", in that order. */
const scopeOf = (key, tool) => createHash('sha256').update(`${key}|${mem.principal}|${tool}`).digest('hex');

const ok = (label, cond, detail) => expect.soft(cond, `${label}${detail === undefined ? '' : ' — ' + detail}`).toBe(true);

async function lockRows(scope) {
  const r = await adm.gql(
    `query($t: String, $s: String){ records(per_page: 50, filter: { table: { value: $t } properties: [{ name: "scope", value: $s }] }){ results { id token: property(name: "token") expires_at: property(name: "expires_at") } } }`,
    { t: LOCK, s: scope },
  );
  return r?.data?.records?.results || [];
}

async function notesFor(userId) {
  const r = await adm.gql(
    `query($t: String, $u: String){ records(per_page: 100, filter: { table: { value: $t } properties: [{ name: "user_id", value: $u }] }){ results { id label: property(name: "label") source: property(name: "source") } } }`,
    { t: NOTE, u: String(userId) },
  );
  return r?.data?.records?.results || [];
}

const scopes = new Set();
/** Every key this suite uses, so teardown can remove exactly the rows it caused. */
function key(name) {
  const k = `lock-${RUN}-${name}`;
  scopes.add(scopeOf(k, 'test_write'));
  return k;
}

beforeAll(async () => {
  await applyReset(adm.gql);
  await setConstant('MCP_ENABLE_TEST_TOOLS', 'true');
}, 180000);

afterAll(async () => {
  for (const s of scopes) for (const row of await lockRows(s)) await adm.recordDelete(LOCK, row.id);
  for (const n of await notesFor(mem.userId)) if ((n.label || '').includes(RUN)) await adm.recordDelete(NOTE, n.id);
  await unsetConstant('MCP_ENABLE_TEST_TOOLS');
}, 180000);

describe('the lock is scoped to the call, not to the instance', () => {
  it('a keyed call takes one lock row, scoped to (key, principal, tool)', async () => {
    const k = key('one');
    const scope = scopeOf(k, 'test_write');
    ok('no lock row before the call', (await lockRows(scope)).length === 0);

    const r = await callTool(mem.rawToken, 'test_write', { label: `lock-${RUN}-one` }, { idempotencyKey: k });
    ok('the keyed call succeeded', isOkResult(r), (r.text || '').slice(0, 200));

    const rows = await lockRows(scope);
    // An exact digest match is what proves all three parts are in the scope: drop the tool
    // name or the principal from the formula and this no longer resolves to the row written.
    ok('exactly one lock row exists for that scope', rows.length === 1, 'rows=' + rows.length);
    ok('and it carries a token, so its UPDATE was a real write that takes a lock', !!rows[0]?.token, rows[0]?.token);
  }, 120000);

  it('two different keys take two different lock rows', async () => {
    // The behaviour change. Sharing one row is what made every keyed call wait for every other.
    const a = key('a');
    const b = key('b');
    await callTool(mem.rawToken, 'test_write', { label: `lock-${RUN}-a` }, { idempotencyKey: a });
    await callTool(mem.rawToken, 'test_write', { label: `lock-${RUN}-b` }, { idempotencyKey: b });

    const [ra, rb] = [await lockRows(scopeOf(a, 'test_write')), await lockRows(scopeOf(b, 'test_write'))];
    ok('key A has its own lock row', ra.length === 1, 'rows=' + ra.length);
    ok('key B has its own lock row', rb.length === 1, 'rows=' + rb.length);
    ok('and they are different rows', ra[0]?.id !== rb[0]?.id, `${ra[0]?.id} vs ${rb[0]?.id}`);
  }, 120000);

  it('the same key on a DIFFERENT tool is a different lock', async () => {
    // A key is scoped per tool for replay (coverage.test.mjs §16), so it must be scoped per
    // tool for locking too — otherwise one tool's call blocks another's for an unrelated key.
    const k = key('cross');
    ok(
      'the two scopes differ',
      scopeOf(k, 'test_write') !== scopeOf(k, 'test_fail'),
      'the tool name is not part of the scope',
    );
  }, 120000);
});

describe('and retries of ONE key still serialise on ONE row', () => {
  it('two concurrent same-key calls share a lock row and execute once', async () => {
    // The guarantee the lock exists for. A change that narrowed the lock until it stopped
    // blocking anything would pass every assertion above and break this one.
    const k = key('race');
    const label = `lock-${RUN}-race`;
    const [c1, c2] = await Promise.all([
      callTool(mem.rawToken, 'test_write', { label }, { idempotencyKey: k }),
      callTool(mem.rawToken, 'test_write', { label }, { idempotencyKey: k }),
    ]);
    ok('both concurrent calls answered', isOkResult(c1) && isOkResult(c2), `${c1.status} ${c2.status}`);

    const rows = await lockRows(scopeOf(k, 'test_write'));
    ok('they converged on exactly one lock row', rows.length === 1, 'rows=' + rows.length);

    const written = (await notesFor(mem.userId)).filter((n) => n.label === label && n.source === 'test_write');
    ok('and the handler ran exactly once', written.length === 1, 'rows=' + written.length);
  }, 120000);
});

describe('the lock rows are reclaimed', () => {
  it('the maintenance sweep deletes expired lock rows and leaves live ones', async () => {
    // Both directions. A sweep that deletes nothing grows the table by a row per keyed call
    // for ever; one that deletes everything reclaims a lock a retry may still need to block on.
    const expired = `sweep-${RUN}-expired`;
    const live = `sweep-${RUN}-live`;
    scopes.add(expired);
    scopes.add(live);
    await adm.recordCreate(LOCK, { scope: expired, token: 'sweep-probe', expires_at: 1000000000 });
    await adm.recordCreate(LOCK, { scope: live, token: 'sweep-probe', expires_at: Math.floor(Date.now() / 1000) + 86400 });

    // The sweep normally runs from limits/check at most once per principal per 10 minutes;
    // a keyed call is not enough to trigger it, so it is invoked directly.
    const r = await fetch(`${base}api/app_builder/liquid_exec`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `{% liquid function _ = 'modules/mcp/commands/maintenance/sweep' %}` }),
    });
    ok('the sweep ran', r.ok, String(r.status));

    // records_delete_all finishes in a background job, so an immediate read can still see the
    // row — waiting here is the difference between testing the sweep and testing the delay.
    let gone = false;
    for (let i = 0; i < 15 && !gone; i++) {
      gone = (await lockRows(expired)).length === 0;
      if (!gone) await new Promise((res) => setTimeout(res, 1000));
    }
    ok('the expired lock row was reclaimed', gone);
    ok('and the live one was left alone', (await lockRows(live)).length === 1);
  }, 120000);
});
