# `just demo [fresh]` and `just -f demo/Justfile side`: a devnet with one-minute epochs,
# YieldLoan v1 deployed, the demo wallets funded, the price record seeded, positions in every
# state (src/scenarios.ts), then the backend and the frontend. `down.sh` stops what this started.
#
# Everything comes from src/config.ts (DEMO_* variables):
#   main profile (default): backend 8787, frontend 5173, starts a devnet on 8080 or reuses a
#     healthy one; `fresh` restarts only a devnet this script started.
#   DEMO_PROFILE=side: backend 5330, frontend 5331, its own wallets and run dir; attaches to the
#     running devnet and never starts, stops or resets one. Runs next to a live demo.
#   DEMO_DRY_RUN=1: preflight only (config, devnet, ports), then print the plan and exit.
set -eu

DEMO="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$DEMO/.." && pwd)"
EPOCH_SECONDS="${DEMO_EPOCH_SECONDS:-60}"
MODE="${1:-}"

step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$1"; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is not installed: $2"; }
listening() { lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
devnet_healthy() { curl -sf --max-time 5 "$DEMO_CHAIN_URL/blocks/latest" >/dev/null 2>&1; }

case "$MODE" in "" | fresh) ;; *) fail "usage: up.sh [fresh]" ;; esac

need node "Node 24 or later"
need just "brew install just"
need curl "your package manager"
need lsof "your package manager"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "Node 24 or later is needed (node:sqlite)"

# --- Preflight: config, devnet, ports. Nothing is started or written before this passes. ---
[ -d "$DEMO/node_modules" ] || (cd "$DEMO" && npm ci --no-fund --no-audit --loglevel=error)
CONFIG="$(cd "$DEMO" && npx tsx src/config.ts --shell)" || fail "demo config refused (see above)"
eval "$CONFIG"
RUN="$DEMO_RUN_DIR"
ours() { [ -f "$RUN/$1.pid" ] && kill -0 "-$(cat "$RUN/$1.pid")" 2>/dev/null; }

DEVNET=start
if [ "$DEMO_DEVNET" = attach ]; then
  [ "$MODE" = fresh ] && fail "attach mode never restarts a devnet: drop 'fresh'"
  devnet_healthy || fail "no healthy devnet at $DEMO_CHAIN_URL; attach mode never starts one"
  DEVNET=reuse
elif listening 8080; then
  if [ "$MODE" = fresh ]; then
    ours devnet || fail "a devnet this demo did not start is running on 8080; stop it yourself, or run 'just demo' to reuse it"
    if [ "${DEMO_DRY_RUN:-}" = 1 ]; then echo "fresh: would stop the devnet this demo started"; else sh "$DEMO/scripts/down.sh"; fi
  elif devnet_healthy; then
    DEVNET=reuse
  else
    fail "port 8080 is in use by something that is not a healthy devnet"
  fi
fi
for port in "$DEMO_BACKEND_PORT" "$DEMO_FRONTEND_PORT"; do
  if listening "$port"; then fail "port $port is in use. Is this demo already running? Stop it with its down command first."; fi
done

if [ "${DEMO_DRY_RUN:-}" = 1 ]; then
  printf 'profile %s · devnet %s (%s) · backend %s · frontend %s\n' "$DEMO_PROFILE" "$DEVNET" "$DEMO_CHAIN_URL" "$DEMO_BACKEND_URL" "$DEMO_URL"
  printf 'deployment %s · run dir %s · wallets %s\n' "$DEMO_DEPLOYMENT" "$RUN" "$DEMO_WALLET_NAMESPACE"
  exit 0
fi

if [ "$DEVNET" = start ]; then need yaci-devkit "npm install -g @bloxbean/yaci-devkit"; fi
need aiken "https://aiken-lang.org/installation-instructions"

step "Installing and building (blueprint, SDK)"
cd "$ROOT"
[ -f .env ] || cp .env.example .env
just -f on-chain/Justfile build >/dev/null
just -f off-chain/Justfile build
for dir in backend frontend; do
  [ -d "$dir/node_modules" ] || (cd "$dir" && npm ci --no-fund --no-audit --loglevel=error)
done
just -f off-chain/Justfile keygen >/dev/null

mkdir -p "$RUN"
spawn() { node "$DEMO/scripts/spawn.mjs" "$@"; }
wait_for() { node "$DEMO/scripts/wait.mjs" "$@" || { tail -n 40 "$RUN/$LAST.log" 2>/dev/null; fail "$LAST did not start (log: $RUN/$LAST.log)"; }; }
envfor() { (cd "$DEMO" && npx tsx src/env.ts --shell "$1"); }

if [ "$DEMO_PROFILE" = main ]; then
  step "Pointing .env at the devnet"
  node devnet/scripts/set-env.mjs >/dev/null
  (cd "$DEMO" && npx tsx src/env.ts)
fi

if [ "$DEVNET" = reuse ]; then
  step "Using the devnet already running at $DEMO_CHAIN_URL"
else
  step "Starting Yaci DevKit (epochs of ${EPOCH_SECONDS} s)"
  spawn devnet "$RUN" yaci-devkit up --enable-yaci-store --epoch-length "$EPOCH_SECONDS"
  LAST=devnet wait_for devnet "" 240
  # yaci-cli runs the node and the indexer outside its process group: remember exactly
  # those processes, so down.sh stops them and nothing else.
  for port in 8080 3001 1337 8090 10000; do lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true; done | sort -u >"$RUN/devnet-children.pids"
fi

# Deploy unless this devnet already holds the deployment's loan reference script.
DEPLOYED=no
if [ "$DEVNET" = reuse ] && [ -f "$DEMO_DEPLOYMENT" ]; then
  REF="$(node -p "require('$DEMO_DEPLOYMENT').loan?.referenceScript?.txHash ?? ''")"
  if [ -n "$REF" ] && curl -sf --max-time 5 "$DEMO_CHAIN_URL/txs/$REF/utxos" >/dev/null 2>&1; then DEPLOYED=yes; fi
fi
if [ "$DEPLOYED" = yes ]; then
  step "YieldLoan already deployed on this devnet ($DEMO_DEPLOYMENT): skipped"
else
  step "Deploying YieldLoan v1 (admin, tUSDC, price record, Settings, loan script)"
  (eval "$(envfor deploy)"; just -f off-chain/Justfile deploy devnet)
  # Until the SDK honours DEPLOYMENT_FILE (interface request), it writes deployments/devnet.json.
  if [ ! -f "$DEMO_DEPLOYMENT" ] && [ -f deployments/devnet.json ]; then cp deployments/devnet.json "$DEMO_DEPLOYMENT"; fi
fi

step "Starting the backend on $DEMO_BACKEND_URL (indexer and API)"
# A new chain: start the index over. On a reused chain the backend's own checks decide.
if [ "$DEVNET" = start ]; then rm -rf "$RUN/data"; fi
(eval "$(envfor backend)"; spawn backend "$ROOT/backend" npx tsx src/main.ts)
LAST=backend wait_for url "$DEMO_BACKEND_URL/api/health" 60

if [ "$DEMO_PROFILE" = side ]; then
  step "Starting the price keeper (the backend's updater is off side by side)"
  spawn price-keeper "$DEMO" npx tsx src/price-keeper.ts
fi

step "Funding wallets, seeding the price and positions in every state (done steps are skipped)"
(cd "$DEMO" && npx tsx src/seed.ts)

step "Starting the frontend on $DEMO_URL"
(eval "$(envfor frontend)"; spawn frontend "$ROOT/frontend" npx vite --port "$DEMO_FRONTEND_PORT" --strictPort)
LAST=frontend wait_for url "$DEMO_URL" 60

printf '\n\033[1;32m✓ YieldLoan demo running at %s\033[0m\n' "$DEMO_URL"
printf '  Connect wallet → pick a demo wallet (DEMO.md). Logs: %s. Stop: the matching down command.\n' "$RUN"
