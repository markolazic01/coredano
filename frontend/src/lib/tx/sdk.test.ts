import fc from "fast-check";
import * as realSdk from "coredano-off-chain";
import { describe, expect, it } from "vitest";
import { configSchema, loanViewSchema, offerViewSchema } from "../api/schemas";
import {
  configFixture,
  loansFixture,
  offersFixture,
} from "../api/mocks/fixtures";
import type { WalletInputs } from "./builders";
import { deploymentOf, sdkTxBuilders } from "./sdk";
import { protocolFee } from "./summary";

const config = configSchema.parse(configFixture);
const offer = offerViewSchema.parse(offersFixture[0]);
const loan = loanViewSchema.parse(loansFixture.asBorrower[0]);
const LENDER_STAKE = { type: "key" as const, hash: "ab".repeat(28) };

const wallet: WalletInputs = {
  address: "addr_test1lender",
  stakeAddress: undefined,
  utxos: [],
  collateral: {
    input: { txHash: "cc".repeat(32), outputIndex: 1 },
    output: {
      address: "addr_test1lender",
      amount: [{ unit: "lovelace", quantity: "5000000" }],
    },
  },
};

/** A stand-in SDK that records what each builder was given. */
function fakeSdk(stake: typeof LENDER_STAKE | null = LENDER_STAKE) {
  const calls: {
    name: string;
    ctx: unknown;
    input: Record<string, unknown>;
  }[] = [];
  const record =
    (name: string) => (ctx: unknown, input: Record<string, unknown>) => {
      calls.push({ name, ctx, input });
      return Promise.resolve(`cbor-${name}`);
    };
  const sdk = {
    ...realSdk,
    chainFetcher: () => ({}) as never,
    addressCredentials: () => ({
      payment: { type: "key" as const, hash: "01".repeat(28) },
      stake,
    }),
    buildCreateOffer: record("create"),
    buildCancelOffer: record("cancel"),
    buildAcceptOffer: record("accept"),
    buildRepay: record("repay"),
    buildClaimDefault: record("claim"),
  } as unknown as typeof realSdk;
  return { sdk, calls };
}

function builders(stake?: typeof LENDER_STAKE | null) {
  const { sdk, calls } = fakeSdk(stake);
  const b = sdkTxBuilders({
    network: "devnet",
    chainUrl: "http://localhost:8787/api/chain",
    config: () => Promise.resolve(config),
    load: () => Promise.resolve(sdk),
  });
  return { b, calls };
}

describe("sdkTxBuilders", () => {
  it("gives the SDK the whole deployment from /api/config", () => {
    const d = deploymentOf(config);
    expect(d.settings.utxo).toEqual(configFixture.settings.utxo);
    expect(d.yieldloan.referenceScript).toEqual(
      configFixture.yieldloan.referenceScript,
    );
    expect(d).not.toHaveProperty("adaUsd");
  });

  it("creates an offer with the wallet's stake credential and the deployment's principal", async () => {
    const { b, calls } = builders();
    const terms = {
      principalAmount: 100_000_000n,
      repayAmount: 101_000_000n,
      collateralLovelace: 500_000_000n,
      durationMs: 300_000,
    };
    expect(await b.createOffer(wallet, { terms, expiresAt: 42 })).toBe(
      "cbor-create",
    );
    expect(calls[0]?.input).toMatchObject({
      walletAddress: wallet.address,
      collateralUtxo: wallet.collateral,
      expiresAt: 42,
      terms: {
        ...terms,
        lenderAddress: wallet.address,
        lenderStake: LENDER_STAKE,
        principal: {
          policyId: config.principal.policyId,
          assetName: config.principal.assetName,
        },
      },
    });
    expect(calls[0]?.ctx).toMatchObject({ network: "devnet" });
  });

  it("refuses to create an offer from an address without a stake key", async () => {
    const { b } = builders(null);
    await expect(
      b.createOffer(wallet, {
        terms: {
          principalAmount: 1n,
          repayAmount: 1n,
          collateralLovelace: 1n,
          durationMs: 1,
        },
        expiresAt: 0,
      }),
    ).rejects.toThrow("stake key");
  });

  it("names the offer an accept spends, with the fee cap", async () => {
    const { b, calls } = builders();
    await b.acceptOffer(wallet, { offer, maxFee: 7n });
    expect(calls[0]?.input).toMatchObject({
      maxFee: 7n,
      position: { kind: "offer", name: offer.name, utxo: offer.utxo },
    });
  });

  it("names the loan a repay or a claim spends", async () => {
    const { b, calls } = builders();
    await b.repay(wallet, { loan });
    await b.claimDefault(wallet, { loan });
    await b.cancelOffer(wallet, { offer });
    expect(calls.map((c) => c.name)).toEqual(["repay", "claim", "cancel"]);
    expect(calls[0]?.input).toMatchObject({
      position: {
        kind: "active",
        name: loan.name,
        utxo: loan.utxo,
        borrowerAddress: loan.borrowerAddress,
        repayFrom: loan.repayFrom,
        defaultFrom: loan.defaultFrom,
      },
    });
    expect(calls[2]?.input).toMatchObject({
      position: { kind: "offer", name: offer.name },
    });
  });
});

describe("protocolFee", () => {
  it("matches the SDK's for any principal, term and rates", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        fc.integer({ min: 0, max: 400 * 86_400_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        (principal, durationMs, feeFixedPpm, feePerYearPpm) => {
          const params = { feeFixedPpm, feePerYearPpm };
          expect(protocolFee(principal, durationMs, params)).toBe(
            realSdk.protocolFee(principal, durationMs, params),
          );
        },
      ),
      { seed: 42 },
    );
  });
});
