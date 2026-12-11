# `just demo-down`: stops what `just demo` started (each in its own process
# group), then any Yaci processes left behind, and blanks the devnet keys.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUN="$ROOT/demo/.run"

for name in frontend backend devnet; do
  pid_file="$RUN/$name.pid"
  [ -f "$pid_file" ] || continue
  pid="$(cat "$pid_file")"
  if kill -0 "-$pid" 2>/dev/null; then
    kill -TERM "-$pid" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "-$pid" 2>/dev/null || break; sleep 1; done
    kill -KILL "-$pid" 2>/dev/null
    echo "stopped $name"
  fi
  rm -f "$pid_file"
done

# yaci-cli supervises the node and may outlive its group; same cleanup as devnet/Justfile clean.
just -f "$ROOT/devnet/Justfile" clean >/dev/null 2>&1 || true
echo "✓ demo stopped"
