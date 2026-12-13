#!/bin/sh
# `just frontend`: the app against the network named in the root .env (preview
# on a fresh clone): the backend API and indexer on 8787, then the frontend on
# 5173. Ctrl-C stops both. For a local devnet with funded wallets use `just demo`.
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

fail() { printf '\033[1;31m✗ %s\033[0m\n' "$1"; exit 1; }
step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
# The last value of KEY in .env, without quotes; empty when absent.
value() { sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '"'; }

[ -f .env ] || cp .env.example .env
NETWORK="$(value CARDANO_NETWORK)"
NETWORK="${NETWORK:-preview}"

[ -f "deployments/$NETWORK.json" ] ||
  fail "deployments/$NETWORK.json is missing: this network has no deployment yet (README, Run it locally)"
if [ "$NETWORK" != devnet ] && [ -z "$(value BLOCKFROST_PROJECT_ID)" ] && [ -z "$(value INDEXER_URL)" ]; then
  fail "set BLOCKFROST_PROJECT_ID in .env to a Blockfrost $NETWORK project id (or INDEXER_URL to a Blockfrost-compatible URL)"
fi
command -v node >/dev/null 2>&1 || fail "node is not installed (Node 24 or later)"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "Node 24 or later is needed (node:sqlite)"
for port in 8787 5173; do
  if command -v lsof >/dev/null 2>&1 && lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "port $port is in use. Is 'just demo' running? Stop it with 'just demo-down'."
  fi
done

step "Installing and building the SDK"
just -f off-chain/Justfile build
for dir in backend frontend; do
  [ -d "$dir/node_modules" ] || (cd "$dir" && npm ci --no-fund --no-audit --loglevel=error)
done

step "Starting the backend on $NETWORK (http://localhost:8787)"
(cd backend && exec npx tsx src/main.ts) &
BACKEND=$!
trap 'kill "$BACKEND" 2>/dev/null || true' EXIT INT TERM
tries=0
until curl -sf --max-time 2 http://localhost:8787/api/health >/dev/null 2>&1; do
  kill -0 "$BACKEND" 2>/dev/null || fail "the backend stopped: see its output above"
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || fail "the backend did not answer on http://localhost:8787/api/health within 60 s"
  sleep 1
done

step "Starting the frontend (http://localhost:5173)"
cd frontend
# The process environment wins over .env, so the frontend always matches the
# backend's network, and demo wallets left in .env by `just demo` stay out of a testnet build.
if [ "$NETWORK" != devnet ]; then
  VITE_NETWORK="$NETWORK" VITE_DEMO_WALLETS= npx vite --port 5173 --strictPort
else
  VITE_NETWORK="$NETWORK" npx vite --port 5173 --strictPort
fi
