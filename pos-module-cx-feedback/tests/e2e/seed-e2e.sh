#!/bin/sh
# Re-creates the Playwright reviews (app/lib/cx_test/e2e_seed) in small parts, each well under
# the 20 s gateway limit, in import mode (no AI calls). Run before every Playwright run: the unit
# suite's Retry failed test re-queues every failed review, including the e2e fixture.
# Usage: sh tests/e2e/seed-e2e.sh [env]   (default: ci when MPKIT_URL is set, else cx-dev)
set -eu
if [ -n "${1:-}" ]; then ENV="$1"; elif [ -n "${MPKIT_URL:-}" ]; then ENV=ci; else ENV=cx-dev; fi
for part in reset 1 2 3 4 5 6 7 8 9 support finish; do
  out=$(pos-cli exec liquid "$ENV" "{% function r = 'cx_test/e2e_seed', part: '$part' %}{{ r }}")
  echo "e2e seed $part: $out"
done
