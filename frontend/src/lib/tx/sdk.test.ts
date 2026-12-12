// The adapter from the app's builders to the v1 SDK (INTERFACES 3.4): each
// app action reaches the right SDK builder with the wallet and the deployment.
import { describe, expect, it } from "vitest";
import { configSchema } from "../api/schemas";
import { configFixture } from "../api/mocks/fixtures";
import type { BuiltTx, WalletInputs } from "./builders";
import { sdkDRep, sdkTxBuilders, type SdkV1 } from "./sdk";

const config = configSchema.parse(configFixture);
const wallet: WalletInputs = {
  address: "addr_test1me",
  stakeAddress: undefined,
  utxos: [],
  collateral: {
    input: { txHash: "cc".repeat(32), outputIndex: 1 },
    output: {
      address: "addr_test1me",
      amount: [{ unit: "lovelace", quantity: "5000000" }],
    },
  },
};

function fakeSdk() {
  const calls: {
    name: string;
    ctx: Record<string, unknown>;
    input: Record<string, unknown>;
  }[] = [];
  let fetchers = 0;
  const rec =
    (name: string, positionId = "pp") =>
    (ctx: unknown, input: unknown): Promise<BuiltTx> => {
      calls.push({
        name,
        ctx: ctx as Record<string, unknown>,
        input: input as Record<string, unknown>,
      });
      return Promise.resolve({
        cbor: `cbor-${name}`,
        positionId,
        validFrom: 1,
        validTo: 2,
      });
    };
  const sdk: SdkV1 = {
    chainFetcher: (url) => {
      fetchers++;
      return { url };
    },
    buildCreate: rec("create", "new"),
    buildTake: rec("take"),
    buildRepay: rec("repay"),
    buildClaimDefault: rec("claim"),
    buildGiveNotice: rec("notice"),
    buildSetPayouts: rec("payouts"),
    buildClose: rec("close"),
    buildWithdrawRewards: rec("withdraw"),
    buildDelegatePool: rec("pool"),
    buildDelegateVote: rec("vote"),
    buildTransfer: rec("transfer", ""),
  };
  const b = sdkTxBuilders({
    network: "preprod",
    chainUrl: "http://api/chain",
    config: () => Promise.resolve(config),
    load: () => Promise.resolve(sdk),
  });
  return { b, calls, fetchers: () => fetchers };
}

describe("sdkTxBuilders", () => {
  it("create passes the terms with the principal asset from the deployment", async () => {
    const { b, calls } = fakeSdk();
    const terms = {
      principalAmount: 5n,
      ratioBps: 30_000,
      minCollateralLovelace: 5_000_000n,
      termMs: 9,
      end: { kind: "renewable" as const },
      rewardsTo: null,
      proceedsTo: null,
    };
    const built = await b.create(wallet, {
      terms,
      expiresAt: 7,
      pool: "pool1x",
    });
    expect(built.positionId).toBe("new");
    const call = calls[0];
    expect(call?.name).toBe("create");
    expect(call?.input).toMatchObject({
      walletAddress: "addr_test1me",
      collateralUtxo: wallet.collateral,
      expiresAt: 7,
      pool: "pool1x",
      terms: {
        ...terms,
        principal: {
          policyId: config.principal.policyId,
          assetName: config.principal.assetName,
        },
      },
    });
    expect(call?.ctx).toMatchObject({
      network: "preprod",
      deployment: config.deployment,
      fetcher: { url: "http://api/chain" },
    });
  });

  it("routes every other action, with DRep choices in the SDK's shape", async () => {
    const { b, calls, fetchers } = fakeSdk();
    const id = { positionId: "p1" };
    await b.take(wallet, { ...id, drep: null });
    await b.take(wallet, { ...id, drep: { kind: "noConfidence" } });
    await b.repay(wallet, id);
    await b.claim(wallet, id);
    await b.giveNotice(wallet, { ...id, as: "borrower" });
    await b.setPayouts(wallet, {
      ...id,
      rewardsTo: "addr_test1r",
      proceedsTo: null,
    });
    await b.close(wallet, id);
    await b.withdraw(wallet, id);
    await b.changePool(wallet, { ...id, pool: "pool1y" });
    await b.changeVote(wallet, { ...id, drep: { kind: "drep", id: "drep1z" } });
    const t = await b.transfer(wallet, {
      ...id,
      unit: "u",
      to: "addr_test1to",
    });
    expect(calls.map((c) => c.name)).toEqual([
      "take",
      "take",
      "repay",
      "claim",
      "notice",
      "payouts",
      "close",
      "withdraw",
      "pool",
      "vote",
      "transfer",
    ]);
    expect(calls[0]?.input.drep).toBeNull();
    expect(calls[1]?.input.drep).toEqual({ alwaysNoConfidence: null });
    expect(calls[4]?.input.as).toBe("borrower");
    expect(calls[5]?.input).toMatchObject({
      rewardsTo: "addr_test1r",
      proceedsTo: null,
    });
    expect(calls[8]?.input.pool).toBe("pool1y");
    expect(calls[9]?.input.drep).toEqual({ dRepId: "drep1z" });
    expect(calls[10]?.input).toMatchObject({ unit: "u", to: "addr_test1to" });
    // a transfer names no position in the SDK; the app keeps tracking its own
    expect(t.positionId).toBe("p1");
    // the fetcher is made once
    expect(fetchers()).toBe(1);
  });

  it("maps the three vote choices", () => {
    expect(sdkDRep({ kind: "abstain" })).toEqual({ alwaysAbstain: null });
    expect(sdkDRep({ kind: "noConfidence" })).toEqual({
      alwaysNoConfidence: null,
    });
    expect(sdkDRep({ kind: "drep", id: "d" })).toEqual({ dRepId: "d" });
  });

  it("a failing SDK load reaches the caller", async () => {
    const b = sdkTxBuilders({
      network: "preprod",
      chainUrl: "x",
      config: () => Promise.resolve(config),
      load: () => Promise.reject(new Error("chunk failed")),
    });
    await expect(b.repay(wallet, { positionId: "p" })).rejects.toThrow(
      "chunk failed",
    );
  });
});
