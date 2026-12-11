# `just demo-down`: stops only what `just demo` started: each process group it recorded
# in demo/.run/*.pid, and the devnet processes it recorded at start. A devnet it reused
# is left running. It never pattern-kills, so no other devnet on the machine is touched.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUN="$ROOT/demo/.run"

stop_group() { # name, pid
  kill -0 "-$2" 2>/dev/null || return 0
  kill -TERM "-$2" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "-$2" 2>/dev/null || break; sleep 1; done
  kill -KILL "-$2" 2>/dev/null
  echo "stopped $1"
}

started_devnet=no
for name in frontend backend devnet; do
  pid_file="$RUN/$name.pid"
  [ -f "$pid_file" ] || continue
  if [ "$name" = devnet ]; then started_devnet=yes; fi
  stop_group "$name" "$(cat "$pid_file")"
  rm -f "$pid_file"
done

children="$RUN/devnet-children.pids"
if [ -f "$children" ]; then
  while read -r pid; do
    if [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null; then echo "stopped devnet process $pid"; fi
  done <"$children"
  rm -f "$children"
fi

# Blank the devnet keys only when the devnet was ours: a reused one is still running.
if [ "$started_devnet" = yes ]; then node "$ROOT/devnet/scripts/set-env.mjs" --clear >/dev/null 2>&1; fi
echo "✓ demo stopped"
