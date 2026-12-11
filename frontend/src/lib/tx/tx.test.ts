import fc from "fast-check";
import { http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { setupMockServer, server, TEST_API } from "../../test/msw";
import { createApiClient } from "../api/client";
import {
  configFixture,
  loansFixture,
  MOCK_TX_HASH,
  offersFixture,
} from "../api/mocks/fixtures";
import { configSchema, loanViewSchema, offerViewSchema } from "../api/schemas";
import type { ConnectedWallet } from "../wallet/types";
import { mockTxBuilders, type TxBuilders } from "./builders";
import { buildTx, isIndexed, runTx, waitFor, walletInputs } from "./flow";
import { formatDate } from "../format";
import { describeTx, protocolFee, type TxAction } from "./summary";

setupMockServer();

const api = createApiClient(TEST_API);
const config = configSchema.parse(configFixture);
const offer = offerViewSchema.parse(offersFixture[0]);
const loan = loanViewSchema.parse(loansFixture.asBorrower[1]);
const collateral = {
  input: { txHash: "cc", outputIndex: 0 },
  output: {
    address: "addr_test1",
    amount: [{ unit: "lovelace", quantity: "5000000" }],
  },
};

function wallet(o: Partial<ConnectedWallet> = {}): ConnectedWallet {
  return {
    id: "w",
    name: "W",
    kind: "demo",
    address: "addr_test1me",
    stakeAddress: "stake_test1me",
    getUtxos: () => Promise.resolve([collateral]),
    getCollateral: () => Promise.resolve(collateral),
    signTx: (tx) => Promise.resolve(`${tx}ff`),
    ...o,
  };
}

const CREATE: TxAction = {
  kind: "createOffer",
  terms: {
    principalAmount: 1n,
    repayAmount: 2n,
    collateralLovelace: 3n,
    durationMs: 60_000,
  },
  expiresAt: 0,
};
const ACTIONS: TxAction[] = [
  { kind: "acceptOffer", offer },
  CREATE,
  { kind: "cancelOffer", offer },
  { kind: "repay", loan },
  { kind: "claimDefault", loan },
];

describe("protocol fee (spec/yieldloan.md, Fee)", () => {
  const Y = 31_536_000_000;

  it("is zero when both parts are zero", () => {
    expect(
      protocolFee(1_000_000n, Y, { feeFixedPpm: 0, feePerYearPpm: 0 }),
    ).toBe(0n);
  });

  it("charges the fixed part plus the yearly part for the term, rounded up", () => {
    // 1% fixed + 2% per year over half a year = 2% of 100
    expect(
      protocolFee(100n, Y / 2, { feeFixedPpm: 10_000, feePerYearPpm: 20_000 }),
    ).toBe(2n);
    expect(protocolFee(1n, 1, { feeFixedPpm: 1, feePerYearPpm: 0 })).toBe(1n);
  });

  it("never falls as the term grows (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.integer({ min: 0, max: Y }),
        fc.integer({ min: 0, max: Y }),
        (p, a, b) => {
          fc.pre(a <= b);
          const params = { feeFixedPpm: 1_000, feePerYearPpm: 5_000 };
          expect(protocolFee(p, a, params)).toBeLessThanOrEqual(
            protocolFee(p, b, params),
          );
        },
      ),
    );
  });
});

describe("describeTx", () => {
  const ctx = {
    now: Date.parse("2026-12-11T12:00:00Z"),
    walletStake: "stake_test1me",
  };

  it("tells a borrower what they lock, get, repay and where the rewards go", () => {
    const s = describeTx({ kind: "acceptOffer", offer }, config, ctx);
    expect(s.title).toBe("Borrow");
    const byLabel = Object.fromEntries(s.lines.map((l) => [l.label, l.value]));
    expect(byLabel["You lock"]).toBe("2,000 ADA");
    expect(byLabel["You get"]).toBe("496 tUSDC");
    expect(byLabel["Repay before"]).toBe("10 Jan 2027");
    expect(byLabel["Staking rewards go to"]).toMatch(/^the lender/);
  });

  it("describes every action with at least one line", () => {
    for (const action of ACTIONS) {
      const s = describeTx(action, config, ctx);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.lines.length).toBeGreaterThan(0);
    }
  });

  it("shows the repay window the loan opens with, and the reserve that comes back", () => {
    const value = (a: TxAction, label: string) =>
      describeTx(a, config, ctx).lines.find((l) => l.label === label)?.value;
    const maturity = ctx.now + offer.durationMs;
    const { repayWindowMs, graceMs } = config.params;
    const accept: TxAction = { kind: "acceptOffer", offer };
    expect(value(accept, "Repay from")).toBe(
      formatDate(maturity - repayWindowMs),
    );
    expect(value(accept, "Repay before")).toBe(formatDate(maturity + graceMs));
    expect(value({ kind: "claimDefault", loan }, "You get")).toContain(
      "ADA reserve",
    );
    expect(value({ kind: "cancelOffer", offer }, "You get back")).toContain(
      "ADA reserve",
    );
  });

  it("names the lender's stake credential and a missing wallet stake", () => {
    const s = describeTx({ kind: "acceptOffer", offer }, config, ctx);
    expect(
      s.lines.find((l) => l.label === "Staking rewards go to")?.value,
    ).toContain(offer.lender.stake.type);
    const c = describeTx(CREATE, config, {
      ...ctx,
      walletStake: undefined,
    });
    expect(c.lines.find((l) => l.label === "Rewards go to")?.value).toBe(
      "your wallet",
    );
  });
});

describe("runTx", () => {
  it("builds, signs and submits, reporting each stage", async () => {
    const stages: string[] = [];
    const hash = await runTx(
      { kind: "acceptOffer", offer },
      { builders: mockTxBuilders(), api, wallet: wallet(), config },
      (s) => stages.push(s),
    );
    expect(hash).toBe(MOCK_TX_HASH);
    expect(stages).toEqual(["building", "signing", "submitting"]);
  });

  it("routes each action to its builder, with the fee cap for accept", async () => {
    const calls: string[] = [];
    const spy = (name: keyof TxBuilders) =>
      vi.fn(() => {
        calls.push(name);
        return Promise.resolve("84");
      });
    const builders: TxBuilders = {
      acceptOffer: spy("acceptOffer"),
      createOffer: spy("createOffer"),
      cancelOffer: spy("cancelOffer"),
      repay: spy("repay"),
      claimDefault: spy("claimDefault"),
    };
    const w = await walletInputs(wallet());
    for (const a of ACTIONS) await buildTx(builders, w, a, config);
    expect(calls).toEqual([
      "acceptOffer",
      "createOffer",
      "cancelOffer",
      "repay",
      "claimDefault",
    ]);
    expect(builders.acceptOffer).toHaveBeenCalledWith(w, { offer, maxFee: 0n });
  });

  it("stops before signing when the wallet has no collateral", async () => {
    const signTx = vi.fn();
    await expect(
      runTx(
        { kind: "repay", loan },
        {
          builders: mockTxBuilders(),
          api,
          wallet: wallet({
            getCollateral: () => Promise.resolve(undefined),
            signTx,
          }),
          config,
        },
        () => undefined,
      ),
    ).rejects.toThrow(/collateral/);
    expect(signTx).not.toHaveBeenCalled();
  });

  it("does not submit when signing is declined", async () => {
    const submit = vi.fn();
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    await expect(
      runTx(
        { kind: "repay", loan },
        {
          builders: mockTxBuilders(),
          api,
          wallet: wallet({
            signTx: () => Promise.reject(new Error("declined")),
          }),
          config,
        },
        () => undefined,
      ),
    ).rejects.toThrow("declined");
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("confirmation", () => {
  it("finds a new offer by its transaction hash", async () => {
    const created = CREATE;
    expect(await isIndexed(api, created, offer.utxo.txHash)()).toBe(true);
    expect(await isIndexed(api, created, "nope")()).toBe(false);
  });

  it("finds the event on the position", async () => {
    expect(
      await isIndexed(api, { kind: "cancelOffer", offer }, offer.utxo.txHash)(),
    ).toBe(true);
    expect(await isIndexed(api, { kind: "repay", loan }, "nope")()).toBe(false);
  });

  it("polls until the check holds, treating errors as not yet", async () => {
    const answers = [
      Promise.reject(new Error("x")),
      Promise.resolve(false),
      Promise.resolve(true),
    ];
    let i = 0;
    const wait = vi.fn(() => Promise.resolve());
    expect(
      await waitFor(() => answers[i++] ?? Promise.resolve(false), { wait }),
    ).toBe(true);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last try", async () => {
    expect(
      await waitFor(() => Promise.resolve(false), {
        tries: 3,
        wait: () => Promise.resolve(),
      }),
    ).toBe(false);
  });
});
