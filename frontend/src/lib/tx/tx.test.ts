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
import { ApiError } from "../api/client";
import { SubmitOutcomeUnknown } from "../errors";
import { WalletError } from "../wallet/types";
import {
  buildTx,
  FlowAbandoned,
  isIndexed,
  runTx,
  walletInputs,
  withTimeout,
} from "./flow";
import {
  describeTx,
  protocolFee,
  repayWindowFor,
  type TxAction,
} from "./summary";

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

describe("describeTx (UX_SPEC.md section 7 copy)", () => {
  const ctx = {
    now: Date.parse("2026-12-11T12:00:00Z"),
    walletStake: "stake_test1me",
  };

  it("tells a borrower what they lock, the window, and that nothing is liquidated", () => {
    const s = describeTx({ kind: "acceptOffer", offer }, config, ctx);
    expect(s.title).toBe("Borrow 496 tUSDC");
    expect(s.sentences[0]).toBe(
      "Lock 2,000 ADA. It stays staked; its rewards pay your lender. Nobody can sell it.",
    );
    expect(s.sentences[1]).toMatch(/^Repay exactly 496 tUSDC (on|between) \d/);
    expect(s.sentences[2]).toContain("No liquidation, ever.");
    expect(s.walletHint).toBe(
      "Check your wallet. You'll see 2,000 ADA locked.",
    );
    expect(s.doneText).toBe("Done! 496 tUSDC is in your wallet.");
    const byLabel = Object.fromEntries(s.lines.map((l) => [l.label, l.value]));
    expect(byLabel["You lock"]).toBe("2,000 ADA");
    expect(byLabel["Staking rewards go to"]).toContain(offer.lender.stake.type);
  });

  it("the repay window ends at default_from: maturity + grace", () => {
    const w = repayWindowFor(ctx.now, offer.durationMs, config.params);
    const maturity = ctx.now + offer.durationMs;
    expect(w).toEqual({
      from: maturity - config.params.repayWindowMs,
      to: maturity + config.params.graceMs,
    });
    expect(
      describeTx({ kind: "acceptOffer", offer }, config, ctx).repayWindow,
    ).toEqual(w);
  });

  it("uses the spec's sentences for post, repay, claim and cancel", () => {
    const text = (a: TxAction) => describeTx(a, config, ctx);
    expect(text(CREATE).doneText).toBe(
      "Offer live. You'll get paid when someone borrows.",
    );
    expect(text({ kind: "repay", loan }).sentences[0]).toMatch(
      /^Pay back [\d,.]+ tUSDC, get your 2,500 ADA back\.$/,
    );
    expect(text({ kind: "repay", loan }).doneText).toBe(
      "Repaid. 2,500 ADA is back in your wallet.",
    );
    expect(text({ kind: "claimDefault", loan }).doneText).toBe(
      "Claimed. The ADA is yours.",
    );
    expect(text({ kind: "cancelOffer", offer }).doneText).toBe(
      "Offer withdrawn. 496 tUSDC is back in your wallet.",
    );
    expect(
      text(CREATE).lines.find((l) => l.label === "Rewards go to")?.value,
    ).toBe("stake_test1me");
    expect(
      describeTx(CREATE, config, { ...ctx, walletStake: undefined }).lines.find(
        (l) => l.label === "Rewards go to",
      )?.value,
    ).toBe("your wallet");
  });

  it("describes every action with a title, a sentence and a detail line", () => {
    for (const action of ACTIONS) {
      const s = describeTx(action, config, ctx);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.sentences.length).toBeGreaterThan(0);
      expect(s.lines.length).toBeGreaterThan(0);
    }
  });
});

const hooks = (steps: string[] = [], alive = () => true) => ({
  onStep: (st: string) => {
    steps.push(st);
  },
  alive,
});

describe("runTx", () => {
  it("builds, signs and submits, reporting each step", async () => {
    const steps: string[] = [];
    const hash = await runTx(
      { kind: "acceptOffer", offer },
      { builders: mockTxBuilders(), api, wallet: wallet(), config },
      hooks(steps),
    );
    expect(hash).toBe(MOCK_TX_HASH);
    expect(steps).toEqual(["building", "signing", "submitting"]);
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
        hooks(),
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
        hooks(),
      ),
    ).rejects.toThrow("declined");
    expect(submit).not.toHaveBeenCalled();
  });

  it("never submits a flow the user abandoned while signing (TX-3)", async () => {
    const submit = vi.fn();
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    let alive = true;
    await expect(
      runTx(
        { kind: "repay", loan },
        {
          builders: mockTxBuilders(),
          api,
          wallet: wallet({
            signTx: (tx) => {
              alive = false;
              return Promise.resolve(`${tx}ff`);
            },
          }),
          config,
        },
        hooks([], () => alive),
      ),
    ).rejects.toBeInstanceOf(FlowAbandoned);
    expect(submit).not.toHaveBeenCalled();
  });

  it("turns a 502 submit_failed into 'outcome unknown' with the locally computed hash (TX-4)", async () => {
    server.use(
      http.post(`${TEST_API}/api/submit`, () =>
        Response.json(
          {
            error: {
              code: "submit_failed",
              message: "the chain could not be reached",
            },
          },
          { status: 502 },
        ),
      ),
    );
    // a signed tx: [body {}, witnesses {}, true, null]
    const signed = "84a0a0f5f6";
    const err = await runTx(
      { kind: "repay", loan },
      {
        builders: mockTxBuilders(),
        api,
        wallet: wallet({ signTx: () => Promise.resolve(signed) }),
        config,
      },
      hooks(),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SubmitOutcomeUnknown);
    expect((err as SubmitOutcomeUnknown).txHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("passes a rejected submit through as an ordinary error", async () => {
    server.use(
      http.post(`${TEST_API}/api/submit`, () =>
        Response.json(
          { error: { code: "submit_rejected", message: "BadInputsUTxO" } },
          { status: 400 },
        ),
      ),
    );
    await expect(
      runTx(
        { kind: "repay", loan },
        { builders: mockTxBuilders(), api, wallet: wallet(), config },
        hooks(),
      ),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

describe("walletInputs re-reads the wallet (WAL-1, WAL-2)", () => {
  it("stops a wallet that switched account", async () => {
    const w = wallet({
      check: () =>
        Promise.resolve({
          address: "addr_test1other",
          stakeAddress: undefined,
          networkOk: true,
        }),
    });
    await expect(walletInputs(w)).rejects.toMatchObject({
      code: "account-changed",
    });
  });

  it("stops a wallet on another network", async () => {
    const w = wallet({
      check: () =>
        Promise.resolve({
          address: "addr_test1me",
          stakeAddress: undefined,
          networkOk: false,
        }),
    });
    await expect(walletInputs(w)).rejects.toMatchObject({
      code: "wrong-network",
    });
  });

  it("passes a wallet that is unchanged", async () => {
    const w = wallet({
      check: () =>
        Promise.resolve({
          address: "addr_test1me",
          stakeAddress: "stake_test1me",
          networkOk: true,
        }),
    });
    expect((await walletInputs(w)).address).toBe("addr_test1me");
  });

  it("calls a wallet that throws on getUtxos locked", async () => {
    const w = wallet({
      getUtxos: () => Promise.reject(new Error("account locked")),
    });
    const e = await walletInputs(w).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WalletError);
    expect((e as WalletError).code).toBe("locked");
  });
});

describe("withTimeout (TX-3)", () => {
  it("rejects with the timeout error when the promise hangs", async () => {
    await expect(
      withTimeout(new Promise(() => undefined), 5, () => new Error("too slow")),
    ).rejects.toThrow("too slow");
  });

  it("resolves when the promise is in time", async () => {
    expect(
      await withTimeout(Promise.resolve(7), 50, () => new Error("x")),
    ).toBe(7);
  });
});

describe("confirmation", () => {
  it("finds a new offer by its transaction hash", async () => {
    const t = { kind: "createOffer" as const, name: null };
    expect(await isIndexed(api, { ...t, txHash: offer.utxo.txHash })()).toBe(
      true,
    );
    expect(await isIndexed(api, { ...t, txHash: "nope" })()).toBe(false);
  });

  it("finds the event on the position", async () => {
    expect(
      await isIndexed(api, {
        kind: "cancelOffer",
        name: offer.name,
        txHash: offer.utxo.txHash,
      })(),
    ).toBe(true);
    expect(
      await isIndexed(api, {
        kind: "repay",
        name: loan.name,
        txHash: "nope",
      })(),
    ).toBe(false);
  });
});
