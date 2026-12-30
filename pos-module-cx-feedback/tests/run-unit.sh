#!/bin/sh
# Runs every Liquid unit test one by one (all at once exceeds the 20 s gateway
# limit). Env: first argument (a .pos environment) or MPKIT_URL in CI.
#   sh tests/run-unit.sh cx-dev
set -eu
cd "$(dirname "$0")/.."
ENV_NAME="${1:-ci}"
FAILED=0
for f in $(ls app/lib/test/cx_feedback/*_test.liquid | sort); do
  name="test/cx_feedback/$(basename "$f" .liquid)"
  if ! node tests/run-test.mjs "$ENV_NAME" "$name"; then
    FAILED=1
  fi
done
exit $FAILED
