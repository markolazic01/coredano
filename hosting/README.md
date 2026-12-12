# Hosting

The whole app runs as one service: `hosting/server.mjs` starts the backend (API, indexer, price
updater, faucet) and serves the built frontend in front of it, at one address. The image is built
by the `Dockerfile` in the repository root.

## On Render (free, redeploys on every push to master)

1. Push `Dockerfile`, `render.yaml` and `hosting/` to `master`.
2. In Render: **New**, **Blueprint**, connect GitHub and pick this repository.
3. Fill in the values it asks for:

   | Key | Value |
   |---|---|
   | `INDEXER_URL` | the Blockfrost-compatible Preview endpoint (empty when using a blockfrost.io project id) |
   | `BLOCKFROST_PROJECT_ID` | its key |
   | `PRICE_SIGNER_MNEMONIC` | from `off-chain/.env` |
   | `FAUCET_MNEMONIC` | from `off-chain/.env` |
   | `DEFAULT_POOL` | a Preview pool id, or empty |

   Never set `DEPLOYER_MNEMONIC` on a host: the backend does not need it.
4. Apply. The first build takes a few minutes; the app is then at `https://<name>.onrender.com`.

Every later push to `master` rebuilds and redeploys it.

## What a free host changes

- **It sleeps** after 15 minutes without a request and takes about a minute to wake. The price
  updater stops while it sleeps, so after a wake no loan can be taken until a fresh price is
  applied (5 minutes on Preview). To keep it awake, set the repository variable `HOSTED_URL` to
  the app's address: `.github/workflows/keep-awake.yml` then asks for `/api/health` every 10
  minutes.
- **Its disk is not kept.** The backend rebuilds its index from the chain on every start; only
  the faucet's claim history is lost.
- **Every visitor has the same peer address** behind the host's proxy, so `render.yaml` raises
  `FAUCET_CLAIMS_PER_IP`. The per-address limit still applies.
- The price signer and the faucet wallet need test ADA for fees.

## Anywhere else that runs a container

```bash
docker build -t yieldloan .          # --build-arg NETWORK=preprod for preprod
docker run --rm -p 10000:10000 --env-file hosting.env -e PUBLIC_URL=http://localhost:10000 yieldloan
```

`hosting.env` holds the keys of the table above plus `PRICE_UPDATER=on`; keep it out of git.
`PUBLIC_URL` is the address visitors use (Render sets it by itself).

## Landing page and app

The public site at `/` comes from `landing/public`. The app at `/app/` uses the
same Vite build as the standalone frontend, with `--base /app/`. Existing app
links such as `/lend` and `/positions/…` redirect under `/app/`. API paths stay
at `/api/`. The standalone frontend development commands still start at Borrow.

To check the combined site locally with the mock API, run from the repository root:

```sh
just -f frontend/Justfile build
(cd frontend && VITE_API_MOCKS=true VITE_NETWORK=preprod VITE_BACKEND_URL=https://yieldloan-demo.invalid npx vite build --base /app/ --outDir dist/preview)
node hosting/preview.mjs frontend/dist/preview
```

Open <http://127.0.0.1:5327/>. This loopback preview does not start the backend.
The Docker build disables mocks and builds the app from source.
