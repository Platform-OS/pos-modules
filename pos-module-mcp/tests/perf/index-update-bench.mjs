#!/usr/bin/env node
/**
 * pos-module-mcp — what `_index_update` costs a record_update.
 *
 * WHY THIS EXISTS. `_index_update` defaults to TRUE, so every record_update also writes the
 * row into the legacy records search index, with a refresh. The engine's bookkeeping writes
 * (chain lock, rate counter, token lifecycle, approval and oauth locks) are all on rows
 * nothing searches, and ledger/append makes TWO of them while holding the mutex every other
 * append queues behind — so that index write is paid inside an instance-wide critical
 * section. tests/ci-static.sh now requires `_index_update: false` on all of them; this is
 * how you find out what it is worth on a given instance.
 *
 * THE ANSWER IS PER-INSTANCE, which is the main thing this bench is for. The platform's own
 * schema says the index "can get very slow for larger amounts of data", and two instances
 * on the same stack, measured the same way on 2026-12-06, differ by an order of magnitude:
 *
 *   pos-ai-app-builder.ps-01  (8,097 records)  1111/1116 ms indexed, 498/409 ms off
 *                                              → ~51 and ~59 ms per update
 *   pos-module-mcp.ps-01      (2,926 records)  343/354 ms indexed, 272/409 ms off
 *                                              → ~6 and ~-5 ms per update, i.e. noise
 *
 * So on one instance this is most of the statement and on another it is not measurable.
 * Run it on yours before quoting a number; do not carry one of these over.
 *
 * METHOD. One row, created and deleted by this script, in a table it is told to use — never
 * a real engine row. Both arms update one string property of that same row, so the only
 * difference between them is the argument. N updates go in ONE GraphQL document, which
 * amortizes the HTTP round trip that would otherwise swamp a 20 ms statement. The arms run
 * A,B,B,A so that drift in instance load over the run cancels instead of landing on
 * whichever arm went first, and each arm is scored by its best round. Every write uses a
 * fresh value, because a no-op update is skipped and would measure nothing.
 *
 *   node tests/perf/index-update-bench.mjs                 # 12 updates per arm
 *   node tests/perf/index-update-bench.mjs 24
 *
 * Env: MCP_URL, MCP_TOKEN (admin) — falls back to the repo .pos "ps".
 *      MCP_BENCH_TABLE / MCP_BENCH_PROP — the disposable table and string property to
 *      write. Defaults to this repo's `test_note` + `label`; another instance needs a
 *      table of its own, and comparing two instances is the point.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const TABLE = process.env.MCP_BENCH_TABLE || 'test_note';
const PROP = process.env.MCP_BENCH_PROP || 'label';
const N = parseInt(process.argv[2] || '12', 10);

function loadEnv() {
  let url = process.env.MCP_URL, token = process.env.MCP_TOKEN;
  if (!url || !token) {
    const here = dirname(fileURLToPath(import.meta.url));
    const dotpos = JSON.parse(readFileSync(resolve(here, '../../.pos'), 'utf8'));
    const env = dotpos.ps || Object.values(dotpos)[0];
    url = url || env.url; token = token || env.token;
  }
  if (!url.endsWith('/')) url += '/';
  return { base: url, admin: token };
}
const { base, admin } = loadEnv();
const GQL = base + 'api/graph';

async function gql(query, variables = {}) {
  const r = await fetch(GQL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Token ' + admin },
    body: JSON.stringify({ query, variables }),
  });
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); }
  catch { throw new Error(`non-JSON response (HTTP ${r.status}): ${text.slice(0, 200)}`); }
  if (body.errors) throw new Error('GraphQL errors: ' + JSON.stringify(body.errors));
  return body.data;
}

const now = () => Number(process.hrtime.bigint() / 1000000n);

/** N sequential updates of one property, in one request. `indexed` picks the arm. */
async function arm(id, indexed, round) {
  const flag = indexed ? '' : '_index_update: false, ';
  const fields = Array.from({ length: N }, (_, i) =>
    `  u${i}: record_update(id: $id, ${flag}record: { properties: [{ name: "${PROP}", value: "${round}-${i}" }] }) { id }`,
  ).join('\n');
  const t0 = now();
  await gql(`mutation bench($id: ID!) {\n${fields}\n}`, { id });
  return now() - t0;
}

const seeded = await gql(
  `mutation { record_create(record: { table: "${TABLE}", properties: [{ name: "${PROP}", value: "index-update-bench" }] }) { id } }`,
);
const id = seeded.record_create.id;

try {
  // A,B,B,A — see METHOD above.
  const a1 = await arm(id, true, 'a1');
  const b1 = await arm(id, false, 'b1');
  const b2 = await arm(id, false, 'b2');
  const a2 = await arm(id, true, 'a2');

  const indexed = Math.min(a1, a2);
  const plain = Math.min(b1, b2);
  console.log(`index-update-bench → ${GQL}`);
  console.log(`  table=${TABLE} property=${PROP} row=${id} updates per arm=${N}`);
  console.log(`  indexed (default)    : ${a1} ms, ${a2} ms  → best ${indexed} ms`);
  console.log(`  _index_update: false : ${b1} ms, ${b2} ms  → best ${plain} ms`);
  console.log(`  the index costs      : ~${Math.round((indexed - plain) / N)} ms per record_update ON THIS INSTANCE`);
} finally {
  await gql(`mutation { record_delete(id: "${id}", table: "${TABLE}") { id } }`);
  console.log(`  cleaned up row ${id}`);
}
