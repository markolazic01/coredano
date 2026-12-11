# Cardano facts this project depends on

The few things that bite. Check exact APIs in the installed types (`node_modules/@meshsdk/*`, `aiken docs`) and the cardano-dev-skills, never from memory.

**Staking, which is the product**
- An address is a payment credential plus an optional stake credential. The ledger pays a UTxO's staking rewards to the address's stake credential, whoever holds the payment part. This is how the lender earns from the borrower's locked ADA.
- Rewards flow only if that stake credential is registered (2 ₳ deposit) and delegated to a pool. A new delegation earns from about two epoch boundaries later, and rewards are paid at the end of an epoch. On the devnet, use short epochs so this shows during a demo.
- Withdrawing a key stake credential's rewards needs that key's signature. Registering or delegating a script stake credential runs the script's `publish` handler; that is stage 2, the router.

**Transactions with scripts**
- Each script input needs a redeemer and the datum (inline here). The transaction also needs a pure-ADA collateral input (CIP-30 `getCollateral`), and its execution units come from evaluation.
- Use a reference script UTxO instead of attaching the script, which keeps transactions small (16 KB limit).
- Validity ranges: on-chain, POSIX milliseconds; off-chain, slots. Convert with the network's slot config (the devnet's comes from its genesis, not preprod's). Upper bound = the loan's `opened_at`.
- Every output with tokens or a datum needs minimum ADA (about 1 to 2 ₳). The offer's `reserve_lovelace` exists for this.
- Double satisfaction: two script inputs can be "paid" by one output. Our defence is the payout tag (an inline datum equal to the position name) on every lender payout.
- Authenticate protocol UTxOs by their NFT (Settings, positions), never by address alone.
- The execution limit is per transaction (Conway: 14M memory, 10B CPU steps); read it from the protocol parameters.

**Plutus data**
- The constructor index is the declaration order (INTERFACES.md section 1). `Option`: `Some` is 0, `None` is 1. `StakeCredential`: `Inline` is 0, `Pointer` is 1. `Bool`: `False` is 0, `True` is 1.

**Wallets (CIP-30)**
- Addresses come back as hex. `signTx(cbor, true)` returns a witness set to merge into the transaction, then submit. Ask for signing only after showing what the transaction does.

**Devnet (Yaci DevKit)**
- Blockfrost-compatible API at `http://localhost:8080/api/v1/`. The admin API, for top-ups, is in `.env` (`YACI_ADMIN_URL`).
- Epoch length and other node options: `yaci-devkit --help`. Only one devnet can run per machine (fixed ports).
