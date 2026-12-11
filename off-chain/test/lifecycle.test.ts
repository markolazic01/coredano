// Full lifecycles on a Yaci devnet: create → accept → repay, create → accept →
// claim default, and create → cancel. Each step is built by the SDK, signed by
// a fresh wallet and checked on chain.
//
// The yieldloan handlers are written in parallel (stream A). Until they are on
// this branch, the SDK runs against the test-only always-succeeds stand-in,
// which checks the ledger rules but not the protocol's. Set
// YIELDLOAN_REAL_VALIDATOR=1 to run the same lifecycles against the blueprint.
import type { MeshWallet, UTxO } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { confirmed, connectDeployer, deploy, type Deployer } from "../src/deploy/deploy.js";
import { loadEnv, walletFrom } from "../src/deploy/env.js";
import { faucet } from "../src/deploy/faucet.js";
import { newMnemonic } from "../src/deploy/keygen.js";
import {
  addressCredentials,
  bech32Address,
  buildAcceptOfferTx,
  buildCancelOfferTx,
  buildClaimDefaultTx,
  buildCreateOfferTx,
  buildRepayTx,
  decodePosition,
  type Deployment,
  type LoanTerms,
  type Position,
  type UtxoRef,
  type YieldLoanContext,
} from "../src/yieldloan/index.js";
import { parseDatum } from "../src/yieldloan/data.js";

const env = loadEnv();
const devnetUp =
  env.network === "devnet" && env.indexerUrl !== "" && env.deployerMnemonic.length > 0;
const realValidator = (process.env.YIELDLOAN_REAL_VALIDATOR ?? "") !== "";

const ADA = 1_000_000n;
const USDC = 1_000_000n;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Party {
  wallet: MeshWallet;
  address: string;
}

describe.skipIf(!devnetUp)(
  `lifecycles on the devnet (${realValidator ? "real validator" : "always-succeeds stand-in"})`,
  () => {
    let deployer: Deployer;
    let deployment: Deployment;
    let ctx: YieldLoanContext;
    // Funded one after another: the deployer's faucet transactions must not race.
    const parties: Party[] = [];

    async function party(): Promise<Party> {
      const wallet = await walletFrom(newMnemonic().split(" "), deployer.provider);
      const address = await wallet.getChangeAddress();
      await faucet(deployment, address, { usdc: 1_000n * USDC, lovelace: 1_000n * ADA }, deployer);
      await faucet(deployment, address, { usdc: 0n, lovelace: 10n * ADA }, deployer);
      return { wallet, address };
    }

    async function walletInput({ address }: Party) {
      const walletUtxos = await deployer.provider.fetchAddressUTxOs(address);
      const collateralUtxo = walletUtxos.find(
        (u) =>
          u.output.amount.length === 1 && BigInt(u.output.amount[0]?.quantity ?? 0) >= 5n * ADA,
      );
      if (collateralUtxo === undefined) throw new Error("no pure-ADA collateral");
      return { walletAddress: address, walletUtxos, collateralUtxo };
    }

    async function signAndSubmit(who: Party, tx: string): Promise<string> {
      const signed = await who.wallet.signTx(tx, true);
      const txHash = await deployer.provider.submitTx(signed);
      await confirmed(deployer.provider, txHash);
      return txHash;
    }

    async function positionAt(ref: UtxoRef): Promise<Position> {
      const [utxo] = await deployer.provider.fetchUTxOs(ref.txHash, ref.outputIndex);
      const position = utxo === undefined ? null : decodePosition(utxo, deployment);
      if (position === null) throw new Error("no position at the output");
      return position;
    }

    /** Indexers serve a transaction's outputs even once spent: ask the address instead. */
    async function unspent(position: Position, address: string): Promise<boolean> {
      const utxos = await deployer.provider.fetchAddressUTxOs(address);
      return utxos.some(
        (u) =>
          u.input.txHash === position.utxo.txHash &&
          u.input.outputIndex === position.utxo.outputIndex,
      );
    }

    const refOf = (txHash: string, outputs: { label?: string }[], label: string): UtxoRef => ({
      txHash,
      outputIndex: outputs.findIndex((o) => o.label === label),
    });

    async function openLoan(lender: Party, borrower: Party): Promise<Position> {
      const stake = addressCredentials(lender.address).stake;
      if (stake === null) throw new Error("the lender address has no stake credential");
      const terms: LoanTerms = {
        lenderAddress: lender.address,
        lenderStake: stake,
        principal: {
          policyId: deployment.principal.policyId,
          assetName: deployment.principal.assetName,
        },
        principalAmount: 100n * USDC,
        repayAmount: 101n * USDC,
        collateralLovelace: 300n * ADA,
        durationMs: 120_000,
      };
      const create = await buildCreateOfferTx(ctx, {
        ...(await walletInput(lender)),
        terms,
        expiresAt: Date.now() + 3_600_000,
      });
      const offerTx = await signAndSubmit(lender, create.tx);
      const offer = await positionAt(refOf(offerTx, create.outputs, "offer"));
      expect(offer.kind).toBe("offer");
      const accept = await buildAcceptOfferTx(ctx, {
        ...(await walletInput(borrower)),
        position: offer,
        maxFee: 0n,
      });
      const loanTx = await signAndSubmit(borrower, accept.tx);
      const loan = await positionAt(refOf(loanTx, accept.outputs, "loan"));
      expect(loan).toMatchObject({
        kind: "active",
        name: offer.name,
        borrowerAddress: borrower.address,
      });
      return loan;
    }

    const tagged = (utxos: UTxO[], name: string) =>
      utxos.find((u) => {
        const datum = u.output.plutusData;
        return (
          datum !== undefined &&
          JSON.stringify(parseDatum(datum)) === JSON.stringify({ bytes: name })
        );
      });

    async function waitUntil(time: number): Promise<void> {
      // The ledger judges validity by the slot of the next block: leave a little margin.
      await sleep(Math.max(0, time - Date.now() + 3_000));
    }

    beforeAll(async () => {
      deployer = await connectDeployer({ ...env, network: "devnet" });
      deployment = await deploy("devnet", {
        env,
        write: false,
        code: realValidator ? "blueprint" : "always-succeeds",
      });
      ctx = { deployment, fetcher: deployer.provider, network: "devnet" };
      for (let i = 0; i < 5; i++) parties.push(await party());
    });

    const takeParty = (): Party => {
      const next = parties.shift();
      if (next === undefined) throw new Error("no funded party left");
      return next;
    };

    it.concurrent("create → accept → repay", async () => {
      const lender = takeParty();
      const borrower = takeParty();
      const loan = await openLoan(lender, borrower);
      if (loan.kind !== "active") throw new Error("expected an active loan");
      await waitUntil(loan.repayFrom);
      const repay = await buildRepayTx(ctx, { ...(await walletInput(borrower)), position: loan });
      await signAndSubmit(borrower, repay.tx);
      const payout = tagged(await deployer.provider.fetchAddressUTxOs(lender.address), loan.name);
      expect(payout?.output.amount).toContainEqual({
        unit: deployment.principal.policyId + deployment.principal.assetName,
        quantity: String(101n * USDC),
      });
      const loanAddress = bech32Address(
        { type: "script", hash: deployment.yieldloan.scriptHash },
        loan.terms.lenderStake,
      );
      expect(await unspent(loan, loanAddress)).toBe(false);
    });

    it.concurrent("create → accept → claim default", async () => {
      const lender = takeParty();
      const borrower = takeParty();
      const loan = await openLoan(lender, borrower);
      if (loan.kind !== "active") throw new Error("expected an active loan");
      await waitUntil(loan.defaultFrom);
      const claim = await buildClaimDefaultTx(ctx, {
        ...(await walletInput(lender)),
        position: loan,
      });
      await signAndSubmit(lender, claim.tx);
      const payout = tagged(await deployer.provider.fetchAddressUTxOs(lender.address), loan.name);
      const lovelace = payout?.output.amount.find((a) => a.unit === "lovelace")?.quantity;
      expect(BigInt(lovelace ?? 0)).toBe(loan.terms.collateralLovelace + loan.reserveLovelace);
    });

    it.concurrent("create → cancel", async () => {
      const lender = takeParty();
      const stake = addressCredentials(lender.address).stake ?? { type: "key", hash: "" };
      const create = await buildCreateOfferTx(ctx, {
        ...(await walletInput(lender)),
        terms: {
          lenderAddress: lender.address,
          lenderStake: stake,
          principal: {
            policyId: deployment.principal.policyId,
            assetName: deployment.principal.assetName,
          },
          principalAmount: 50n * USDC,
          repayAmount: 50n * USDC,
          collateralLovelace: 100n * ADA,
          durationMs: 120_000,
        },
        expiresAt: Date.now() + 3_600_000,
      });
      const offerTx = await signAndSubmit(lender, create.tx);
      const offer = await positionAt(refOf(offerTx, create.outputs, "offer"));
      const cancel = await buildCancelOfferTx(ctx, {
        ...(await walletInput(lender)),
        position: offer,
      });
      await signAndSubmit(lender, cancel.tx);
      expect(await unspent(offer, deployment.yieldloan.address)).toBe(false);
    });
  },
);

describe.runIf(devnetUp && !realValidator)(
  "lifecycles against the real yieldloan validator",
  () => {
    it.skip("needs stream A's handlers (s1/onchain); rerun with YIELDLOAN_REAL_VALIDATOR=1 once merged", () => {
      expect(realValidator).toBe(true);
    });
  },
);
