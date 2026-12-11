# `just demo`: a devnet with one-minute epochs, YieldLoan deployed, four demo
# wallets funded (the lenders' stake keys delegated), real offers on the
# market, then the backend and the frontend. `just demo-down` stops it all.
set -eu

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEMO="$ROOT/demo"
RUN="$DEMO/.run"
EPOCH_SECONDS="${DEMO_EPOCH_SECONDS:-60}"
URL="http://localhost:5173"

step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$1"; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is not installed: $2"; }
spawn() { node "$DEMO/scripts/spawn.mjs" "$@"; }
wait_for() { node "$DEMO/scripts/wait.mjs" "$@" || { tail -n 40 "$RUN/$LAST.log" 2>/dev/null; fail "$LAST did not start (log: demo/.run/$LAST.log)"; }; }

need node "Node 24 or later"
need just "brew install just"
need aiken "https://aiken-lang.org/installation-instructions"
need yaci-devkit "npm install -g @bloxbean/yaci-devkit"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "Node 24 or later is needed (node:sqlite)"
for port in 8080 8787 5173; do
  if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "port $port is in use. Is a demo already running? Run 'just demo-down' first."
  fi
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

step "Starting Yaci DevKit (epochs of ${EPOCH_SECONDS} s)"
mkdir -p "$RUN"
spawn devnet "$RUN" yaci-devkit up --enable-yaci-store --epoch-length "$EPOCH_SECONDS"
LAST=devnet wait_for devnet "" 240

step "Deploying YieldLoan (Settings, tUSDC, reference script)"
just -f off-chain/Justfile deploy devnet

step "Starting the backend (indexer and API)"
rm -f backend/.cache/yieldloan-devnet.sqlite*
spawn backend "$ROOT/backend" npx tsx src/main.ts
LAST=backend wait_for url http://localhost:8787/api/health 60

step "Funding the demo wallets, delegating the lenders, seeding offers"
(cd demo && npx tsx src/setup.ts http://localhost:8787)

step "Starting the frontend"
spawn frontend "$ROOT/frontend" npx vite --port 5173 --strictPort
LAST=frontend wait_for url "$URL" 60

printf '\n\033[1;32m✓ YieldLoan demo running at %s\033[0m\n' "$URL"
printf '  Connect wallet → pick Borrower or Lender A/B/C (demo). Logs: demo/.run/. Stop: just demo-down\n'
