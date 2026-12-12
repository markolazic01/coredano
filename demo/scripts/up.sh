# `just demo [fresh]`: a devnet with one-minute epochs, YieldLoan deployed, four demo
# wallets funded (the lenders' stake keys delegated), real offers on the market, then
# the backend and the frontend. `just demo-down` stops what this started.
#
# A healthy devnet already on 8080 is reused, and setup skips the steps already done,
# so a rerun keeps live loans. `fresh` restarts the devnet, but only one this script
# started (demo/.run/devnet.pid); it never stops a devnet it did not start.
set -eu

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEMO="$ROOT/demo"
RUN="$DEMO/.run"
EPOCH_SECONDS="${DEMO_EPOCH_SECONDS:-60}"
URL="http://localhost:5173"
CHAIN="http://localhost:8080/api/v1"
MODE="${1:-}"

step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$1"; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is not installed: $2"; }
spawn() { node "$DEMO/scripts/spawn.mjs" "$@"; }
wait_for() { node "$DEMO/scripts/wait.mjs" "$@" || { tail -n 40 "$RUN/$LAST.log" 2>/dev/null; fail "$LAST did not start (log: demo/.run/$LAST.log)"; }; }
listening() { lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
ours() { [ -f "$RUN/$1.pid" ] && kill -0 "-$(cat "$RUN/$1.pid")" 2>/dev/null; }
devnet_healthy() { curl -sf --max-time 5 "$CHAIN/blocks/latest" >/dev/null 2>&1; }

case "$MODE" in "" | fresh) ;; *) fail "usage: just demo [fresh]" ;; esac

need node "Node 24 or later"
need just "brew install just"
need aiken "https://aiken-lang.org/installation-instructions"
need yaci-devkit "npm install -g @bloxbean/yaci-devkit"
need curl "your package manager"
need lsof "your package manager"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "Node 24 or later is needed (node:sqlite)"

# The devnet: start one, reuse a healthy one, or refuse.
DEVNET=start
if listening 8080; then
  if [ "$MODE" = fresh ]; then
    ours devnet || fail "a devnet this demo did not start is running on 8080; stop it yourself, or run 'just demo' to reuse it"
    sh "$DEMO/scripts/down.sh"
  elif devnet_healthy; then
    DEVNET=reuse
  else
    fail "port 8080 is in use by something that is not a healthy devnet"
  fi
fi
for port in 8787 5173; do
  if listening "$port"; then fail "port $port is in use. Is a demo already running? Run 'just demo-down' first."; fi
done

step "Installing and building (blueprint, SDK)"
cd "$ROOT"
[ -f .env ] || cp .env.example .env
just -f on-chain/Justfile build >/dev/null
just -f off-chain/Justfile build
for dir in backend frontend demo; do
  [ -d "$dir/node_modules" ] || (cd "$dir" && npm ci --no-fund --no-audit --loglevel=error)
done

step "Pointing .env at the devnet"
node devnet/scripts/set-env.mjs >/dev/null
(cd demo && npx tsx src/env.ts)
just -f off-chain/Justfile keygen >/dev/null

mkdir -p "$RUN"
if [ "$DEVNET" = reuse ]; then
  step "Reusing the devnet already running on 8080"
else
  step "Starting Yaci DevKit (epochs of ${EPOCH_SECONDS} s)"
  spawn devnet "$RUN" yaci-devkit up --enable-yaci-store --epoch-length "$EPOCH_SECONDS"
  LAST=devnet wait_for devnet "" 240
  # yaci-cli runs the node and the indexer outside its process group: remember exactly
  # those processes, so demo-down stops them and nothing else.
  for port in 8080 3001 1337 8090 10000; do lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true; done | sort -u >"$RUN/devnet-children.pids"
fi

# Deploy unless this devnet already holds the deployment's reference script.
DEPLOYED=no
if [ "$DEVNET" = reuse ] && [ -f deployments/devnet.json ]; then
  REF="$(node -p 'require("./deployments/devnet.json").yieldloan.referenceScript.txHash')"
  if curl -sf --max-time 5 "$CHAIN/txs/$REF/utxos" >/dev/null 2>&1; then DEPLOYED=yes; fi
fi
if [ "$DEPLOYED" = yes ]; then
  step "YieldLoan already deployed on this devnet: skipped"
else
  step "Deploying YieldLoan (Settings, tUSDC, reference script)"
  just -f off-chain/Justfile deploy devnet
fi

step "Starting the backend (indexer and API)"
# A new chain: start the index over. On a reused chain the backend's own checks decide.
if [ "$DEVNET" = start ]; then rm -f backend/.cache/yieldloan-devnet.sqlite*; fi
spawn backend "$ROOT/backend" npx tsx src/main.ts
LAST=backend wait_for url http://localhost:8787/api/health 60

step "Funding the demo wallets, delegating the lenders, seeding offers (done steps are skipped)"
(cd demo && npx tsx src/setup.ts http://localhost:8787)

step "Starting the frontend"
spawn frontend "$ROOT/frontend" npx vite --port 5173 --strictPort
LAST=frontend wait_for url "$URL" 60

printf '\n\033[1;32m✓ YieldLoan demo running at %s\033[0m\n' "$URL"
printf '  Connect wallet → pick Borrower or Lender A/B/C (demo). Logs: demo/.run/. Stop: just demo-down\n'
