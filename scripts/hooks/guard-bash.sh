#!/usr/bin/env bash
# Claude Code PreToolUse hook (Bash): refuses commands that break the shared devnet or
# other sessions' work. Exit 2 blocks the call and shows the agent the reason (stderr).
# Test: scripts/hooks/guard-bash.test.sh
set -uo pipefail

cmd=$(jq -r '.tool_input.command // empty')
[ -n "$cmd" ] || exit 0

# A word in command position: line start or after ; & | ( ` $( or a quote, then any
# sudo / env / exec prefixes and VAR=value assignments.
at='(^|[;&|(`"'"'"']|\$\()[[:space:]]*((sudo|env|exec|command|time|nohup|npx|-y|--yes)[[:space:]]+|[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*'
side='DEMO_PROFILE=side'

block() {
  echo "Blocked by scripts/hooks/guard-bash.sh: $1" >&2
  exit 2
}

if grep -Eq "${at}(@bloxbean/)?yaci-devkit([[:space:]]|$|[;&|)])" <<<"$cmd"; then
  block "any bare yaci-devkit command (even --version) kills the running devnet. Use the devnet only through its APIs; the owner starts and stops it."
fi
if grep -Eq "${at}just([[:space:]]+-f[[:space:]]+[^[:space:]]+)?[[:space:]]+demo-down([[:space:]]|$|[;&|)])" <<<"$cmd" ||
  grep -Eq "${at}just[[:space:]]+-f[[:space:]]+(\./)?demo/Justfile[[:space:]]+down([[:space:]]|$|[;&|)])" <<<"$cmd"; then
  block "just demo-down stops the shared devnet demo. Only the owner stops it; a side stack stops with: just -f demo/Justfile side-down"
fi
if { grep -Eq "${at}just[[:space:]]+demo([[:space:]]|$|[;&|)])" <<<"$cmd" ||
  grep -Eq "${at}just[[:space:]]+-f[[:space:]]+(\./)?demo/Justfile[[:space:]]+up([[:space:]]|$|[;&|)])" <<<"$cmd"; } &&
  ! grep -Fq "$side" <<<"$cmd"; then
  block "just demo (re)starts the shared main demo. Run a side copy next to it instead: just -f demo/Justfile side (DEMO_PROFILE=side)."
fi
if grep -Eq "${at}git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+stash([[:space:]]|$|[;&|)])" <<<"$cmd"; then
  # each git stash in the command must be a read-only list / show, or a push with a
  # message (-m / --message) so its entry can be found again
  while IFS= read -r use; do
    grep -Eq "^stash[[:space:]]+(list|show)([[:space:]]|$)" <<<"$use" ||
      grep -Eq "^stash[[:space:]]+push[[:space:]](.*[[:space:]])?(-m|--message)([[:space:]=]|$)" <<<"$use" ||
      block "git stash without push -m: the stash stack is shared by every worktree and session, so a bare stash, pop or apply can take someone else's changes. Prefer a WIP commit; if you must, git stash push -u -m \"<unique tag>\" and restore by SHA."
  done < <(grep -oE "git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+stash([^;&|)]*)" <<<"$cmd" | sed -E 's/^git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+//')
fi
exit 0
