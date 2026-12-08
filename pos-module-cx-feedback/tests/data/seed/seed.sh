set -eu

# Usage: ./tests/data/seed/seed.sh [env] [--keep-data]
#   CI:      ./tests/data/seed/seed.sh            (env comes from MPKIT_* variables)
#   Our dev: ./tests/data/seed/seed.sh cx-dev --keep-data
# A fresh CI instance gets a throwaway API key value: unit tests stub every
# API call, and nothing in CI reaches Anthropic.

POS_ENV="${1:-}"
KEEP_DATA="${2:-}"

pos-cli modules install --dev
if [ "$KEEP_DATA" != "--keep-data" ]; then
  pos-cli data clean $POS_ENV --auto-confirm --include-schema
fi
pos-cli deploy $POS_ENV

if [ "${CI:-}" = "true" ] && [ -z "$POS_ENV" ]; then
  pos-cli constants set --name modules/cx_feedback/ANTHROPIC_API_KEY --value "ci-stub-key" ci
fi

# settings + starter dictionary (idempotent)
pos-cli exec liquid "${POS_ENV:-ci}" "{% liquid
  assign s = { \"timezone\": \"America/New_York\", \"property_keys\": [{ \"key\": \"project_type\", \"label\": \"Project type\" }, { \"key\": \"inspection_type\", \"label\": \"Inspection type\" }, { \"key\": \"ward\", \"label\": \"Ward\" }, { \"key\": \"inspection_date\", \"label\": \"Inspection date\" }, { \"key\": \"permit\", \"label\": \"Permit\" }] }
  function r = 'modules/cx_feedback/commands/install/apply', settings: s
  echo r | json
%}"

# e2e (example app only): a sign-in token for Playwright (tests/.e2e-token, git-ignored),
# the admin the example access hook lets in, and the UI test reviews.
if [ ! -s tests/.e2e-token ]; then
  (umask 077; openssl rand -hex 24 > tests/.e2e-token)
fi
pos-cli constants set --name CX_FEEDBACK_EXAMPLE_LOGIN_TOKEN --value "$(cat tests/.e2e-token)" ${POS_ENV:-ci} > /dev/null
pos-cli constants set --name CX_FEEDBACK_EXAMPLE_ADMINS --value "cx-e2e-admin@example.com" ${POS_ENV:-ci} > /dev/null
for part in reset 1 2 3 finish; do
  pos-cli exec liquid "${POS_ENV:-ci}" "{% function r = 'cx_test/e2e_seed', part: '$part' %}{{ r }}"
  echo " (e2e seed $part)"
done
