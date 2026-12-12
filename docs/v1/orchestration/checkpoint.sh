#!/usr/bin/env bash
# Push v1 branches and a snapshot of each worktree's uncommitted work to origin.
# Snapshots go to wip/v1-<stream> (force-updated) and never touch the agents' index or branches.
REPO=/Users/conache/workspace/fun/hackathons/cardano-anywhere/coredano
LOG=/private/tmp/claude-501/s/657629739800/scratchpad/v1/checkpoint.log
once() {
  for w in "$REPO"/.claude/worktrees/v1-*; do
    [ -d "$w" ] || continue
    name=$(basename "$w"); br=$(git -C "$w" rev-parse --abbrev-ref HEAD 2>/dev/null) || continue
    git -C "$w" push -q origin "$br" 2>>"$LOG" || echo "$(date -u +%T) push $br rejected" >>"$LOG"
    if [ -n "$(git -C "$w" status --porcelain 2>/dev/null)" ]; then
      idx=$(mktemp); cp "$(git -C "$w" rev-parse --git-path index)" "$idx"
      GIT_INDEX_FILE="$idx" git -C "$w" add -A 2>>"$LOG"
      tree=$(GIT_INDEX_FILE="$idx" git -C "$w" write-tree); rm -f "$idx"
      c=$(git -C "$w" commit-tree "$tree" -p HEAD -m "wip($name): checkpoint $(date -u +%FT%TZ) of uncommitted work on $br")
      git -C "$w" push -q -f origin "$c:refs/heads/wip/$name" 2>>"$LOG" && echo "$(date -u +%T) $name: $br + wip snapshot" >>"$LOG"
    else
      echo "$(date -u +%T) $name: $br clean" >>"$LOG"
    fi
  done
}
if [ "$1" = once ]; then once; exit; fi
while true; do once; sleep 600; done
