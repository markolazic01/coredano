#!/usr/bin/env bash
# Claude Code PostToolUse hook: fast feedback after every file edit.
# Every edit: format + lint on the edited file (fast). At most once every
# THROTTLE seconds per component: the related tests (Aiken: quick check).
# Silent on success; on failure it returns a short report to the agent
# (decision "block"). The full gate is still `just check` at ticket close.
set -uo pipefail

file=$(jq -r '.tool_input.file_path // .tool_response.filePath // empty')
[ -n "$file" ] && [ -f "$file" ] || exit 0
root=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || exit 0
rel=${file#"$root"/}
component=${rel%%/*}
out=$(mktemp)
THROTTLE=${AFTER_EDIT_THROTTLE:-300}
stamp="$root/.git-hook-stamps/$component"
due_tests() { # true when this component's tests haven't run for THROTTLE seconds
  local now last; now=$(date +%s); last=$(cat "$stamp" 2>/dev/null || echo 0)
  [ $((now - last)) -ge "$THROTTLE" ] || return 1
  mkdir -p "$(dirname "$stamp")" && echo "$now" >"$stamp"
}

run() { # run <label> <cmd...>: append output of a failing step to $out
  local label=$1; shift
  if ! "$@" >"$out.step" 2>&1; then
    { echo "✗ $label"; tail -n 25 "$out.step"; } >>"$out"
  fi
}

case "$component:$rel" in
  on-chain:*.ak)
    cd "$root/on-chain"
    run "aiken fmt --check" aiken fmt --check
    due_tests && run "aiken check (quick)" aiken check -D --seed 42 --max-success 20
    ;;
  off-chain:*.ts|backend:*.ts|frontend:*.ts|frontend:*.tsx)
    pkg="$root/$component"; f=${rel#"$component"/}
    [ -x "$pkg/node_modules/.bin/prettier" ] || exit 0
    cd "$pkg"
    run "prettier" ./node_modules/.bin/prettier --check "$f"
    [ -x node_modules/.bin/eslint ] && run "eslint" ./node_modules/.bin/eslint --max-warnings 0 "$f"
    [ -x node_modules/.bin/vitest ] && due_tests && run "related tests" ./node_modules/.bin/vitest related "$f" --run --passWithNoTests --reporter=dot
    ;;
  *) exit 0 ;;
esac

if [ -s "$out" ]; then
  jq -n --arg r "Checks failed after editing $rel. Fix before moving on:
$(head -c 4000 "$out")" '{decision: "block", reason: $r}'
fi
rm -f "$out" "$out.step"
exit 0
