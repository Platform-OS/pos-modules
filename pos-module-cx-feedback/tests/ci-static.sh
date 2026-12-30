#!/bin/sh
# Static gate for pos-module-cx-feedback (Technical PRD §3, CX-01). Fails when:
#   1. a page lacks `metadata.permission` or the require_access gate;
#   2. a POST page does not check CSRF (helpers/require_csrf or csrf_request_valid);
#   3. module code references a module outside the allowed set;
#   4. a page runs GraphQL directly, or a partial calls queries, commands or GraphQL;
#   5. a partial prints html_safe on anything but JSON built in code;
#   6. the API key constant is read outside the API templates and the config checks;
#   7. the survey link secret is read outside helpers/survey_token/secret;
#   8. a value is validated with ^...$ (per line) instead of \A...\z.
set -eu

cd "$(dirname "$0")/.."
ROOT=modules/cx_feedback/public
FAIL=0

# 1 + 2. Pages: permission, gate, CSRF on POST.
if [ -d "$ROOT/views/pages" ]; then
  for f in $(find "$ROOT/views/pages" -name '*.liquid'); do
    case "$f" in
      "$ROOT/views/pages/cx/"*)
        # public survey answer pages (CX-61): no sign-in; gated by the signed token
        if ! grep -q "modules/cx_feedback/commands/surveys/answer" "$f"; then
          echo "ci-static: public page $f does not verify the survey token"; FAIL=1
        fi
        ;;
      *)
        if ! grep -q 'permission:' "$f"; then
          echo "ci-static: $f has no metadata.permission"; FAIL=1
        fi
        if ! grep -q "modules/cx_feedback/helpers/require_access" "$f"; then
          echo "ci-static: $f does not include modules/cx_feedback/helpers/require_access"; FAIL=1
        fi
        ;;
    esac
    if grep -qE '^method: post' "$f"; then
      if ! grep -qE "modules/cx_feedback/helpers/require_csrf|csrf_request_valid" "$f"; then
        echo "ci-static: $f is a POST page without a CSRF check"; FAIL=1
      fi
    fi
  done
fi

# 3. Module boundary.
ALLOWED='cx_feedback|core|common-styling'
BAD=$(grep -rhoE "['\"]modules/[a-z_-]+/" "$ROOT" 2>/dev/null \
  | sed -E "s/['\"]modules\/([a-z_-]+)\//\1/" | sort -u | grep -vE "^($ALLOWED)$" || true)
if [ -n "$BAD" ]; then
  echo "ci-static: references to modules outside the allowed set: $BAD"; FAIL=1
fi

# 4. Layering.
PAGE_GQL=$(grep -rlE '^\s*graphql [a-z_]+ = |\{%-? *graphql ' "$ROOT/views/pages" 2>/dev/null || true)
if [ -n "$PAGE_GQL" ]; then
  echo "ci-static: pages running GraphQL directly (use a lib/queries wrapper):"; echo "$PAGE_GQL"; FAIL=1
fi
PARTIAL_DATA=$(grep -rlE "'modules/cx_feedback/(queries|commands)/|^\s*graphql |\{%-? *graphql " "$ROOT/views/partials" 2>/dev/null || true)
if [ -n "$PARTIAL_DATA" ]; then
  echo "ci-static: partials calling queries, commands or GraphQL (pass the data in):"; echo "$PARTIAL_DATA"; FAIL=1
fi

# 5. html_safe in views only after `json`; user text is printed with `raw_escape_string` (escaped
#    once whatever the host's output mode, escape or sanitize: never as markup).
UNSAFE=$(grep -rnE 'html_safe' "$ROOT/views" 2>/dev/null | grep -vE 'json \| html_safe' || true)
if [ -n "$UNSAFE" ]; then
  echo "ci-static: html_safe on something other than escape or json output:"; echo "$UNSAFE"; FAIL=1
fi

# 6. The API key is read only where allowed.
KEY_USE=$(grep -rlF 'ANTHROPIC_API_KEY' "$ROOT" 2>/dev/null \
  | grep -vE 'api_calls/anthropic_(messages|get)\.liquid$|lib/commands/anthropic/messages\.liquid$|lib/queries/analysis/status\.liquid$|lib/helpers/config_status\.liquid$' || true)
if [ -n "$KEY_USE" ]; then
  echo "ci-static: the API key constant is read outside the allowed files:"; echo "$KEY_USE"; FAIL=1
fi

# 7. The survey link secret is read only by helpers/survey_token/secret (CX-60).
SECRET_USE=$(grep -rlF 'CX_FEEDBACK_SURVEY_SECRET' "$ROOT" 2>/dev/null \
  | grep -vE 'lib/helpers/survey_token/secret\.liquid$|lib/commands/install/apply\.liquid$|lib/commands/surveys/invite/(check|execute)\.liquid$' || true)
if [ -n "$SECRET_USE" ]; then
  echo "ci-static: the survey secret constant is named outside the allowed files:"; echo "$SECRET_USE"; FAIL=1
fi
SECRET_READ=$(grep -rlF 'constants.CX_FEEDBACK_SURVEY_SECRET' "$ROOT" 2>/dev/null \
  | grep -vE 'lib/helpers/survey_token/secret\.liquid$' || true)
if [ -n "$SECRET_READ" ]; then
  echo "ci-static: the survey secret is read outside helpers/survey_token/secret:"; echo "$SECRET_READ"; FAIL=1
fi

# 8. ^ and $ match per line, so "x<newline>12" passes '^[0-9]+$': whole values use \A and \z (CX-20).
ANCHORS=$(grep -rnF "matches: '^" "$ROOT" 2>/dev/null || true)
if [ -n "$ANCHORS" ]; then
  echo "ci-static: matches with ^...$ (use \\A...\\z):"; echo "$ANCHORS"; FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then
  exit 1
fi
echo "ci-static: ok"
