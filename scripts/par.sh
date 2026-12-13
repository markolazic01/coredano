#!/usr/bin/env bash
# Runs each argument as a shell command, all at once, from the current directory. Each one's
# output is kept apart and printed when it ends (in argument order), after a ✓ or ✗ line with
# its time. An argument "name :: command" is reported as name. Exits 1 if any command failed.
# Used by the `check` recipes (docs/stage1/QUALITY.md).
set -uo pipefail
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
pids=()
i=0
for cmd in "$@"; do
  (
    SECONDS=0
    bash -c "${cmd#* :: }" >"$dir/$i.log" 2>&1
    echo "$? $SECONDS" >"$dir/$i.rc"
  ) &
  pids+=($!)
  i=$((i + 1))
done
failed=0
i=0
for cmd in "$@"; do
  wait "${pids[$i]}"
  read -r rc secs <"$dir/$i.rc"
  case "$cmd" in *" :: "*) cmd=${cmd%% :: *} ;; esac
  if [ "$rc" = 0 ]; then
    echo "✓ $cmd (${secs}s)"
  else
    echo "✗ $cmd (${secs}s, exit $rc)"
    failed=1
  fi
  sed 's/^/    /' "$dir/$i.log"
  i=$((i + 1))
done
exit "$failed"
