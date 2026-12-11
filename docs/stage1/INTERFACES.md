# Stage 1 interfaces

The contract between the parallel tracks. A track builds against these shapes, never against another track's source. To change one, write the change and the reason in your status file (`docs/stage1/status/<track>.md`). The integration track applies it.

Additive changes (new optional fields, query params, union members) needed by the state-machine fixes and the v2 UX are approved by the coordinator: make them here in the same commit as the code and tests, and list them in your status file. Breaking changes still go through the coordinator.

## 1. On-chain types (source of truth: `on-chain/lib/yieldloan/types.ak`)

The only type change in stage 1:

```aiken
pub type LoanTerms {
  lender_address: Address,
  lender_stake: Credential,      // was lender_stake_key: VerificationKeyHash
  principal_asset: Asset,
  principal_amount: Int,
  repay_amount: Int,
  collateral_lovelace: Int,
  duration_ms: Int,
}
```

- Plutus data constructor indexes (keep them stable):
  - `PositionDatum`: `Offer` 0, `Active` 1
  - `SpendAction`: `CancelOffer` 0, `AcceptOffer` 1, `Repay` 2, `ClaimDefault` 3
  - `MintAction`: `MintPosition` 0, `BurnPosition` 1
  - `Credential`: `VerificationKey` 0, `Script` 1
- Payout tag: the inline datum on each lender payout output of Repay and ClaimDefault is the bare position asset name, as Plutus `ByteArray` data (`B <32 bytes>`).
- Blueprint: `blueprint/plutus.json`, validator `yieldloan.yieldloan.spend` / `.mint`, parameters `(settings_policy, settings_token_name)`.

## 2. Deployment file (written by the SDK's deploy step, read by everyone else)

Path: `deployments/<network>.json`, where `<network>` is `devnet` or `preprod`. It is committed for preprod and gitignored for the devnet.

```json
{
  "network": "devnet",
  "deployedAt": "2026-12-11T18:00:00Z",
  "yieldloan": {
    "scriptHash": "hex28",
    "address": "addr_test1w...",
    "referenceScript": { "txHash": "hex32", "outputIndex": 0 }
  },
  "settings": {
    "policyId": "hex28",
    "tokenName": "hex",
    "utxo": { "txHash": "hex32", "outputIndex": 0 }
  },
  "principal": { "policyId": "hex28", "assetName": "hex", "ticker": "tUSDC", "decimals": 6 },
  "params": { "minDurationMs": 60000, "maxDurationMs": 31536000000, "repayWindowMs": 60000, "graceMs": 60000, "feeFixedPpm": 0, "feePerYearPpm": 0, "minPrincipal": 1000000 }
}
```

- Devnet params allow loans of a few minutes.
- Preprod params:
  - minimum term 14 days, maximum 365 days;
  - repay window 7 days and grace 3 days, fixed for every term.
- Devnet minimum term 2 minutes. `params.maxValidityMs` (optional): the widest accept validity range.
- Every network's values satisfy the Settings validator's ranges: `0 < repayWindowMs < minDurationMs <= maxDurationMs`, `graceMs >= 0` (spec, Settings value).
- `settings.utxo` is where Settings was minted. It moves on every propose or apply, so clients find Settings by its NFT (`policyId` + `tokenName`) at the Settings script's enterprise address, never by this reference.

## 3. SDK (`off-chain/src/yieldloan/`, exported from `coredano-off-chain`)

Browser-safe: no `fs` and no `process` in `index.ts`. Node-only helpers live in `node.ts`. Amounts are `bigint`, times are POSIX milliseconds as `number`.

```ts
type Network = "devnet" | "preprod";
type Credential = { type: "key" | "script"; hash: string };
type AssetId = { policyId: string; assetName: string };
interface LoanTerms {
  lenderAddress: string; lenderStake: Credential; principal: AssetId;
  principalAmount: bigint; repayAmount: bigint; collateralLovelace: bigint; durationMs: number;
}
type Position =
  | { kind: "offer"; name: string; utxo: UtxoRef; terms: LoanTerms; expiresAt: number }
  | { kind: "active"; name: string; utxo: UtxoRef; terms: LoanTerms; borrowerAddress: string;
      reserveLovelace: bigint; repayFrom: number; defaultFrom: number };
type UtxoRef = { txHash: string; outputIndex: number };

interface YieldLoanContext { deployment: Deployment; fetcher: IFetcher; evaluator?: IEvaluator; network: Network }

// Every builder returns an unsigned transaction (CBOR hex). The caller signs and submits.
// Validity upper bounds stay inside the node's forecast horizon (3k/f slots; ctx.horizonMs or read from genesis).
buildCreateOffer(ctx, { walletAddress, walletUtxos, collateralUtxo, terms, expiresAt }): Promise<string>
buildCancelOffer(ctx, { walletAddress, walletUtxos, collateralUtxo, position }): Promise<string>
buildAcceptOffer(ctx, { walletAddress, walletUtxos, collateralUtxo, position, maxFee }): Promise<string>
buildRepay(ctx, { walletAddress, walletUtxos, collateralUtxo, position }): Promise<string>
buildClaimDefault(ctx, { walletAddress, walletUtxos, collateralUtxo, position }): Promise<string>

// buildCreateOffer also takes `now?: number` (default the clock) and refuses an expiresAt under SUBMIT_MARGIN_MS (60 s) ahead.
// Builders read Settings by its NFT and a position only if its UTxO is still unspent.

// Every refusal is a YieldLoanError (message in plain words) with:
class YieldLoanError extends Error {
  reason: "rejected"   // a protocol rule is broken; retrying will not help
        | "gone"       // the offer was accepted or cancelled, or the loan already repaid or claimed
        | "too-early"  // repay or claim opens at retryAt (the first slot at or after repayFrom / defaultFrom)
        | "too-late";  // the offer expired, or the loan defaulted, or that deadline is under the submit margin away
  retryAt: number | null;  // set for "too-early"
}
// Submit margin: a built accept or repay has at least min(60 s, a third of the node's forecast horizon) of validity left.
// A repay's validity may end exactly at defaultFrom (an exclusive bound).

decodePosition(utxo: UTxO, deployment: Deployment): Position | null   // null for anything that isn't a valid position
encodeLoanTerms(terms: LoanTerms): Data;  positionName(seed: UtxoRef): string;  protocolFee(principal: bigint, durationMs: number, params): bigint
termsForLoanSize({ collateralLovelace, adaUsd, loanSizePct, durationMs, principal, extraRepayPct }): Pick<LoanTerms, ...>
```

Node-only (`coredano-off-chain/node`):

```ts
deploy(network): Promise<Deployment>             // the Settings NFT and UTxO, the tUSDC policy, the reference script; writes deployments/<network>.json
faucet(deployment, address, { usdc: bigint; lovelace?: bigint }): Promise<string /* txHash */>   // on a devnet, first tops the deployer up through YACI_ADMIN_URL when it holds under 5,000 ADA
```

## 4. Backend REST API (`backend/`, port `BACKEND_PORT`, default 8787)

All JSON. Amounts are decimal strings in base units, for example `"494000000"`. Times are ISO 8601 strings. Errors: `{ "error": { "code": "string", "message": "string" } }` with a 4xx or 5xx status.

| Method and path | Response |
|---|---|
| `GET /api/health` | `{ ok: true, network, tip: { slot, time } }` |
| `GET /api/config` | the deployment file, plus `{ adaUsd }` |
| `GET /api/offers?minLoanSize=&term=&lender=` | `{ offers: OfferView[] }` (`lender=<bech32>`: that lender's own offers, expired ones included) |
| `GET /api/loans?address=` | `{ asBorrower: LoanView[], asLender: LoanView[] }` (address is bech32; it matches the payment or stake credential) |
| `GET /api/positions/:name` | `OfferView` or `LoanView`, plus `events: Event[]` |
| `GET /api/stats` (offeredPrincipal excludes expired offers) | `{ offeredPrincipal, lockedLovelace, activeLoans, repaidLoans, defaultedLoans, uniqueLenders }` |
| `GET /api/market/ada-price?days=180` | `{ points: [{ t, usd }] }` (CoinGecko, cached 5 min, saved to disk so a demo survives without internet) |
| `GET /api/market/staking-yield?epochs=10` | `{ points: [{ epoch, apyPct }] }` (total rewards / active stake × 73) |
| `GET /api/rewards?stake=` | `{ totalLovelace, perEpoch: [{ epoch, lovelace }] }` (rewards paid to a lender's stake credential) |
| `POST /api/faucet` `{ address }` | `{ txHash }` (rate-limited per address; devnet and preprod only) |
| `POST /api/submit` `{ cbor }` | `{ txHash }` (relays a signed transaction to the chain) |
| `GET /api/chain/*` | keyless, allowlisted Blockfrost-compatible proxy for the browser's transaction builder (UTxOs, parameters, genesis, scripts); 503 `chain_unavailable` when the indexer is unreachable |

```ts
OfferView = { name, utxo, lender: { address, stake }, principal, principalAmount, repayAmount, collateralLovelace,
              durationMs, expiresAt, loanSizePct /* principal ÷ collateral value at today's price */, lenderAprPct }
LoanView  = OfferView & { borrowerAddress, openedAt, repayFrom, defaultFrom,
              status: "active" | "repay-window" | "claimable" | "repaid" | "defaulted", rewardsEarnedLovelace }
// null until known: expiresAt (offer never indexed), openedAt, loanSizePct and adaUsd (no price yet),
// lenderAprPct (no staking yield; always on Yaci). GET /api/health has tip: null before the first sync.
// lender.stake is a Credential.
Event     = { type: "created" | "cancelled" | "accepted" | "repaid" | "claimed", txHash, time }
```

## 5. Environment (`.env` at the root; never commit secrets)

| Key | Who sets it | Use |
|---|---|---|
| `CARDANO_NETWORK` | the person | `devnet` or `preprod` |
| `INDEXER_URL` | `devnet` dev step, or the person (Demeter) | Blockfrost-compatible base URL; blank on preprod with `BLOCKFROST_PROJECT_ID` set means Blockfrost preprod |
| `BLOCKFROST_PROJECT_ID` | the person (Demeter or Blockfrost) | empty on the devnet |
| `KUPO_URL`, `OGMIOS_URL` | optional | Stage 2 |
| `YACI_ADMIN_URL` | `devnet` dev step | devnet top-ups |
| `DEPLOYER_MNEMONIC` | generated by `just -f off-chain/Justfile keygen` into `off-chain/.env` (gitignored) | deploy and faucet |
| `BACKEND_PORT` | default 8787 | |
| `VITE_BACKEND_URL` | default `http://localhost:8787` | frontend |
| `VITE_NETWORK` | mirrors `CARDANO_NETWORK` | frontend |
| `FRONTEND_ORIGIN`, `BACKEND_DATA_DIR`, `POLL_INTERVAL_MS`, `REWARDS_REFRESH_MS`, `LOG_LEVEL` | optional | backend |
| `VITE_DEMO_WALLETS` | `just demo` | devnet only: `[{ label, words }]` |

Devnet demo wallets: four mnemonics (Borrower, Lenders A to C) derived deterministically by `demo/src/wallets.ts` and funded by `just demo`. Devnet only, never on preprod.
