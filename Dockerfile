# YieldLoan as one hosted service: the backend (API, indexer, price updater, faucet) and the
# built frontend, served together by hosting/server.mjs. Build from the repository root:
#
#   docker build -t yieldloan .                       # preview
#   docker build -t yieldloan --build-arg NETWORK=preprod .
#
# Keys are never baked in: pass them as environment variables at run time (hosting/README.md).

FROM node:24-bookworm-slim AS build
ARG NETWORK=preview
WORKDIR /app

# Dependencies first, so these layers are rebuilt only when a lockfile changes.
COPY off-chain/package.json off-chain/package-lock.json off-chain/
RUN cd off-chain && npm ci --no-fund --no-audit
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --no-fund --no-audit
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci --no-fund --no-audit

COPY off-chain off-chain
COPY backend backend
COPY frontend frontend
# Two files outside those folders are imported at build time: the SDK's test fixtures read the
# blueprint, and the frontend's mock API reads the back-test table.
COPY blueprint blueprint
COPY docs/v1/backtest docs/v1/backtest

# The SDK first: the backend loads off-chain/dist and the frontend bundles it.
RUN cd off-chain && npx tsc -p tsconfig.build.json
RUN cd backend && npm run build
# VITE_BACKEND_URL=/ makes the app call the API on its own address (same origin, no CORS).
RUN cd frontend \
  && VITE_NETWORK=$NETWORK VITE_BACKEND_URL=/ VITE_API_MOCKS=false VITE_DEMO_WALLETS= \
     npx vite build --base /app/
RUN cd off-chain && npm prune --omit=dev && cd ../backend && npm prune --omit=dev


FROM node:24-bookworm-slim
ARG NETWORK=preview
ENV NODE_ENV=production \
    CARDANO_NETWORK=$NETWORK \
    PORT=10000 \
    BACKEND_DATA_DIR=/tmp/yieldloan
WORKDIR /app

COPY --from=build /app/off-chain/package.json off-chain/package.json
COPY --from=build /app/off-chain/node_modules off-chain/node_modules
COPY --from=build /app/off-chain/dist off-chain/dist
COPY --from=build /app/backend/package.json backend/package.json
COPY --from=build /app/backend/node_modules backend/node_modules
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/frontend/dist frontend/dist
COPY deployments deployments
COPY docs/v1/backtest/risk.json docs/v1/backtest/risk.json
COPY hosting/server.mjs hosting/static.mjs hosting/
COPY landing/public landing/public

USER node
EXPOSE 10000
CMD ["node", "hosting/server.mjs"]
