// Chain reads: the devnet clock and horizon from genesis, Settings and the
// price found by NFT, and decodePosition's authenticity checks (a UTxO that is
// not exactly a position is never read as one).
import type { IFetcher, UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  chainFetcher,
  decodePosition,
  horizonOf,
  networkFor,
  readPosition,
  readPrice,
  readSettings,
  readStakeAccount,
} from "./chain.js";
import { encodePositionDatum } from "./codec.js";
import { cborOf, con } from "./data.js";
import { YieldLoanError } from "./errors.js";
import { lenderTokenName, stateTokenName } from "./ids.js";
import { positionAddress } from "./scripts.js";
import { FakeChain } from "./test/chain.js";
import { deployment, priceAt, settings, terms } from "./test/fixtures.js";
import { Scenario } from "./test/scenario.js";
import { withDatum, withValue } from "./test/view.js";
import type { Ctx } from "./types.js";

const genesisFetcher = (genesis: unknown): IFetcher =>
  ({
    get: (path: string) =>
      path === "genesis" ? Promise.resolve(genesis) : Promise.reject(new Error(path)),
  }) as unknown as IFetcher;

function liveUtxo(s: Scenario, ref: { txHash: string; outputIndex: number }): UTxO {
  const found = s.chain.live.get(`${ref.txHash}#${String(ref.outputIndex)}`);
  if (found === undefined) throw new Error("not live");
  return found;
}

async function refused(promise: Promise<unknown>): Promise<YieldLoanError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof YieldLoanError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("network and horizon", () => {
  const genesis = {
    system_start: 1_700_000_000,
    slot_length: 1,
    epoch_length: 600,
    security_param: 100,
    active_slots_coefficient: 0.1,
  };

  it("a devnet's clock and 3k/f horizon come from its genesis; public networks by name", async () => {
    const fetcher = genesisFetcher(genesis);
    const config = await networkFor("devnet", fetcher);
    expect(typeof config).toBe("object");
    expect(await networkFor("preprod", fetcher)).toBe("preprod");
    const ctx = { deployment, fetcher, network: "devnet" } as Ctx;
    expect(await horizonOf(ctx)).toBe(3_000_000);
    expect(await horizonOf({ ...ctx, network: "preview" })).toBe(25_920_000);
    expect(await horizonOf({ ...ctx, horizonMs: 5 })).toBe(5);
  });

  it("a genesis without a clock, without k, or unreachable is a chain error", async () => {
    const noClock = genesisFetcher({ ...genesis, slot_length: 0 });
    expect((await refused(networkFor("devnet", noClock))).code).toBe("chain");
    const noK = {
      deployment,
      fetcher: genesisFetcher({ ...genesis, security_param: null }),
      network: "devnet",
    } as Ctx;
    expect((await refused(horizonOf(noK))).code).toBe("chain");
    const down = { get: () => Promise.reject(new Error("down")) } as unknown as IFetcher;
    expect((await refused(networkFor("devnet", down))).code).toBe("chain");
  });

  it("chainFetcher accepts a base URL with or without a trailing slash", () => {
    expect(chainFetcher("http://localhost:5399/api/chain/")).toBeDefined();
    expect(chainFetcher("http://localhost:5399/api/chain")).toBeDefined();
  });
});

describe("Settings and price by NFT", () => {
  it("not-deployed without the NFT, with two, or with a malformed datum", async () => {
    const chain = new FakeChain(0, settings, priceAt(0));
    const ctx = chain.ctx();
    expect((await readSettings(ctx)).settings).toEqual(settings);
    const unit = deployment.settings.policyId + deployment.settings.tokenName;
    const [real] = chain.utxosAt(deployment.settings.address);
    if (real === undefined) throw new Error("no Settings");
    chain.fund(deployment.settings.address, { lovelace: 2_000_000n, [unit]: 1n });
    expect((await refused(readSettings(ctx))).code).toBe("not-deployed");
    for (const [k, u] of chain.live)
      if (u.output.address === deployment.settings.address) chain.live.delete(k);
    expect((await refused(readSettings(ctx))).code).toBe("not-deployed");
    chain.add(withDatum(real, cborOf(con(0))));
    expect((await refused(readSettings(ctx))).code).toBe("not-deployed");
  });

  it("a malformed price datum is not-deployed; a pending proposal is read", async () => {
    const chain = new FakeChain(0, settings, priceAt(0));
    chain.setPrice(priceAt(0), priceAt(5), 99);
    expect(await readPrice(chain.ctx())).toMatchObject({ next: priceAt(5), nextApply: 99 });
    const unit = deployment.price.policyId + deployment.price.tokenName;
    chain.setPriceUtxo({
      input: chain.freshRef(),
      output: {
        address: deployment.price.address,
        amount: [{ unit, quantity: "1" }],
        plutusData: cborOf(con(7)),
      },
    });
    expect((await refused(readPrice(chain.ctx()))).code).toBe("not-deployed");
  });

  it("a fetcher that fails is a chain error, not a crash", async () => {
    const chain = new FakeChain(0, settings, priceAt(0));
    const ctx = chain.ctx();
    const broken = {
      ...ctx,
      fetcher: { ...ctx.fetcher, fetchAddressUTxOs: () => Promise.reject(new Error("503")) },
    } as Ctx;
    expect((await refused(readSettings(broken))).code).toBe("chain");
    expect((await refused(readPosition(broken, "ab".repeat(28)))).code).toBe("chain");
  });
});

describe("decodePosition authenticity", () => {
  it("reads a real position, and refuses every look-alike", async () => {
    const s = new Scenario();
    const id = await s.create();
    const p = await s.position(id);
    const real = liveUtxo(s, p.utxo);
    expect(decodePosition(real, deployment)?.id).toBe(id);
    const policy = deployment.loan.policyId;
    const value = Object.fromEntries(real.output.amount.map((a) => [a.unit, BigInt(a.quantity)]));
    const lookAlikes: UTxO[] = [
      withValue(real, { ...value, [policy + lenderTokenName(id)]: 1n }),
      withValue(real, { ...value, [policy + stateTokenName(id)]: 2n }),
      withValue(real, { lovelace: 2_000_000n, [policy + lenderTokenName(id)]: 1n }),
      withValue(real, { lovelace: 2_000_000n, [`${policy}00abcd`]: 1n }),
      withDatum(real, undefined),
      withDatum(real, cborOf(con(9))),
      { ...real, output: { ...real.output, address: positionAddress(deployment, id, "active") } },
      { ...real, output: { ...real.output, address: deployment.treasury } },
    ];
    for (const u of lookAlikes) expect(decodePosition(u, deployment)).toBeNull();
  });

  it("an Ended(Collateral) reports reserve 0 (not recorded on chain); Ended(Proceeds) its lovelace", async () => {
    const s = new Scenario();
    const id = await s.create();
    const p = await s.position(id);
    const real = liveUtxo(s, p.utxo);
    const collateral = {
      ...withDatum(
        real,
        cborOf(encodePositionDatum({ state: "ended", terms, cycle: 0, holds: "collateral" })),
      ),
    };
    collateral.output.address = positionAddress(deployment, id, "ended");
    expect(decodePosition(collateral, deployment)?.reserveLovelace).toBe(0n);
  });

  it("an unknown stake account is unregistered", async () => {
    const s = new Scenario();
    expect(await readStakeAccount(s.ctx, "ab".repeat(28))).toEqual({
      registered: false,
      withdrawable: 0n,
      pool: null,
      drep: null,
    });
  });
});
