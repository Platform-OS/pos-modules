#!/bin/sh
# Static gates for pos-module-mcp (no instance, no secrets). Run from the module root.
set -eu

# The engine (Layer 1) references no business module — only itself, `core`
# (validations, command helpers) and `user` (accounts, sessions and RBAC).
offenders=$(grep -rhoE "modules/[a-z0-9_]+" modules/mcp/public/ | sort -u | grep -vxE "modules/(mcp|core|user)" || true)
if [ -n "$offenders" ]; then
  echo "engine references modules other than mcp/core/user:"
  echo "$offenders"
  exit 1
fi
echo "engine references only modules/mcp, modules/core and modules/user ✓"

# No engine write feeds the legacy records search index. `_index_update` defaults to TRUE,
# so forgetting it indexes the row into Elasticsearch, with a refresh, inside the statement —
# and for the ledger mutex that happens inside the critical section every other request
# queues behind. Nothing reads that index (the `customizations` query is its only reader and
# the engine does not use it), and it is deprecated in the platform's own schema. What
# forgetting it costs is per-instance — ~55 ms per update on one measured instance and
# nothing measurable on a smaller one: tests/perf/index-update-bench.mjs.
# Counted per file rather than per line: records_update_all spells its arguments one per
# line, so the call and its opt-out are never on the same line.
offenders=$(for f in $(grep -rl 'record_update(\|records_update_all(' modules/mcp/public/); do
  writes=$(grep -vE '^ *#' "$f" | grep -oE 'record_update\(|records_update_all\(' | wc -l)
  optouts=$(grep -c '_index_update: false' "$f" || true)
  [ "$writes" -le "$optouts" ] || echo "  $f — $writes write(s), $optouts opt-out(s)"
done)
if [ -n "$offenders" ]; then
  echo "record_update without _index_update: false — writes the deprecated legacy search index:"
  echo "$offenders"
  exit 1
fi
echo "no engine write feeds the legacy records search index ✓"

# Every harness/suite parses.
find tests -name '*.mjs' -exec node --check {} \;
echo "harnesses parse ✓"

# The generated seed migration must be byte-identical to the committed one.
node tests/seed/generate_migrations.mjs --check

# Author-boundary security gate for every tool's manifest, handler and query.
node tests/lib/lint-tools.mjs --strict
