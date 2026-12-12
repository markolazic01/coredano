# Stops only what up.sh started in this run dir ($DEMO_RUN_DIR, default demo/.run): each
# process group it recorded, and the devnet processes it recorded when it started a devnet.
# A devnet it reused or attached to is left running. It never pattern-kills, so no other
# devnet, backend or frontend on the machine is touched.
set -u

DEMO="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$DEMO/.." && pwd)"
CONFIG="$(cd "$DEMO" && npx tsx src/config.ts --shell)" || exit 2
eval "$CONFIG"
RUN="$DEMO_RUN_DIR"

stop_group() { # name, pid
  kill -0 "-$2" 2>/dev/null || return 0
  kill -TERM "-$2" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "-$2" 2>/dev/null || break; sleep 1; done
  kill -KILL "-$2" 2>/dev/null
  echo "stopped $1"
}

started_devnet=no
for name in frontend price-keeper backend devnet; do
  pid_file="$RUN/$name.pid"
  [ -f "$pid_file" ] || continue
  if [ "$name" = devnet ]; then
    # Attach mode never records a devnet; refuse to act on one that somehow appears.
    if [ "$DEMO_DEVNET" = attach ]; then echo "attach mode: leaving the devnet alone"; continue; fi
    started_devnet=yes
  fi
  stop_group "$name" "$(cat "$pid_file")"
  rm -f "$pid_file"
done

children="$RUN/devnet-children.pids"
if [ -f "$children" ] && [ "$DEMO_DEVNET" != attach ]; then
  while read -r pid; do
    if [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null; then echo "stopped devnet process $pid"; fi
  done <"$children"
  rm -f "$children"
fi

# Blank the devnet keys only when the devnet was ours: a reused one is still running.
if [ "$started_devnet" = yes ] && [ "$DEMO_PROFILE" = main ]; then node "$ROOT/devnet/scripts/set-env.mjs" --clear >/dev/null 2>&1; fi
echo "✓ demo stopped ($DEMO_PROFILE)"
