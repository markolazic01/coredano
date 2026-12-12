import { http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { setupMockServer, server, TEST_API } from "../../test/msw";
import { offerRow, view } from "../../test/views";
import { ApiError, createApiClient } from "../api/client";
import {
  configFixture,
  eventsOf,
  MOCK_NOW,
  MOCK_PAYOUT,
  MOCK_TX_HASH,
} from "../api/mocks/fixtures";
import { configSchema } from "../api/schemas";
import { formatWhen } from "../format";
import { SubmitOutcomeUnknown } from "../errors";
import type { ConnectedWallet } from "../wallet/types";
import { WalletError } from "../wallet/types";
import { mockTxBuilders, type BuiltTx, type TxBuilders } from "./builders";
import {
  buildTx,
  FlowAbandoned,
  isIndexed,
  runTx,
  walletInputs,
  withTimeout,
} from "./flow";
import { describeTx, TX_KINDS, windowAtTake, type TxAction } from "./summary";

setupMockServer();

const api = createApiClient(TEST_API);
const config = configSchema.parse(configFixture);
const offer = offerRow("book-safe");
const loan = view("borrower-window");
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
  kind: "create",
  terms: {
    principalAmount: 500_000_000n,
    ratioBps: 30_000,
    minCollateralLovelace: 5_000_000n,
    termMs: 90 * 86_400_000,
    end: { kind: "payBack" },
    rewardsTo: null,
    proceedsTo: null,
  },
  expiresAt: MOCK_NOW + 30 * 86_400_000,
  pool: "pool1x",
};
const lent = view("lender-lent");
const ACTIONS: TxAction[] = [
  CREATE,
  { kind: "take", offer },
  { kind: "repay", position: loan },
  { kind: "claim", position: view("lender-claimable") },
  { kind: "giveNotice", position: view("lender-running"), as: "lender" },
  {
    kind: "setPayouts",
    position: lent,
    rewardsTo: MOCK_PAYOUT,
    proceedsTo: null,
  },
  { kind: "close", position: view("lender-proceeds") },
  { kind: "withdraw", position: lent },
  {
    kind: "transfer",
    position: lent,
    side: "lender",
    unit: lent.units.lender,
    to: MOCK_PAYOUT,
  },
];

const hooks = (steps: string[] = [], alive = () => true) => ({
  onStep: (s: string) => {
    steps.push(s);
  },
  alive,
});

const ctx = { now: MOCK_NOW, address: null };

describe("describeTx: what the user signs, in plain words (spec 7, UC1-UC9)", () => {
  it("covers every action with a title, a sentence, a wallet hint and a detail line", () => {
    expect(ACTIONS.map((a) => a.kind).sort()).toEqual([...TX_KINDS].sort());
    for (const a of ACTIONS) {
      const d = describeTx(a, config, ctx);
      expect(d.title.length).toBeGreaterThan(0);
      expect(d.sentences.length).toBeGreaterThan(0);
      expect(d.walletHint).toMatch(/Check your wallet/);
      expect(d.lines.length).toBeGreaterThan(0);
    }
  });

  it("UC2: the pre-sign line says lock, get, repay by (about), no interest, no liquidation, default", () => {
    const d = describeTx({ kind: "take", offer }, config, ctx);
    const due = windowAtTake(MOCK_NOW, offer.terms.termMs, config.settings).due;
    expect(due).toBe(MOCK_NOW + 90 * 86_400_000);
    expect(d.sentences[0]).toBe(
      "You lock 2,419 ADA · you get 500 tUSDC · you repay 500 tUSDC by about 11 Mar 2027 · no interest · no liquidation · miss the date and the ADA goes to the lender.",
    );
    expect(d.doneText).toBe(
      "Loan open. Repay 500 tUSDC between 4 Mar 2027 and 14 Mar 2027.",
    );
    expect(d.repayWindow).toEqual({
      from: due - 7 * 86_400_000,
      to: due + 3 * 86_400_000,
    });
  });

  it("UC2/UC6: a renewable offer has no date until notice, and no calendar window", () => {
    const d = describeTx(
      { kind: "take", offer: offerRow("book-renewable") },
      config,
      ctx,
    );
    expect(d.sentences[0]).toMatch(
      /you repay 1,000 tUSDC after either side gives notice/,
    );
    expect(d.doneText).toMatch(
      /renews every 180 days until someone gives notice/,
    );
    expect(d.repayWindow).toBeNull();
  });

  it("UC2: without a fresh quote the lock is priced at signing", () => {
    const d = describeTx(
      { kind: "take", offer: { ...offer, quote: null } },
      config,
      ctx,
    );
    expect(d.sentences[0]).toMatch(/^You lock ADA ·/);
  });

  it("UC1: posting says the offer is live and waits for a borrower", () => {
    const d = describeTx(CREATE, config, ctx);
    expect(d.doneText).toBe("Offer live. Waiting for a borrower.");
    expect(d.lines).toContainEqual({
      label: "Rewards go to",
      value: "whoever holds the lender token",
    });
  });

  it("UC5: repaying a keep-lending loan before `until` says it goes back on offer; after, the loan ends", () => {
    const keep = view("borrower-soon");
    const before = describeTx({ kind: "repay", position: keep }, config, ctx);
    expect(before.sentences[2]).toMatch(/goes back on offer/);
    const after = describeTx({ kind: "repay", position: keep }, config, {
      ...ctx,
      now: MOCK_NOW + 365 * 86_400_000,
    });
    expect(after.sentences[2]).toBe("The loan ends.");
  });

  it("UC4: repaying burns the borrower token", () => {
    expect(
      describeTx({ kind: "repay", position: loan }, config, ctx).sentences.join(
        " ",
      ),
    ).toMatch(/borrower token is burned/);
  });

  it("no summary mentions the vote, a DRep or a stake pool (owner decision, 12 Dec)", () => {
    for (const a of ACTIONS) {
      const d = describeTx(a, config, ctx);
      const text = [
        ...d.sentences,
        d.doneText,
        ...d.lines.map((l) => `${l.label} ${l.value}`),
      ].join(" ");
      expect(text, a.kind).not.toMatch(/vote|drep|abstain|stake pool/i);
    }
  });

  it("QA-2: the done text uses the chain's opened_at (the Take's upper bound), not when the sheet opened", () => {
    const openedAt = MOCK_NOW + 20 * 86_400_000;
    const d = describeTx({ kind: "take", offer }, config, {
      ...ctx,
      validTo: openedAt,
    });
    const w = windowAtTake(openedAt, offer.terms.termMs, config.settings);
    expect(d.doneText).toBe(
      `Loan open. Repay 500 tUSDC between ${formatWhen(w.from, config.dayMs)} and ${formatWhen(w.to, config.dayMs)}.`,
    );
    expect(d.repayWindow).toEqual({ from: w.from, to: w.to });
    expect(d.sentences[0]).not.toMatch(/about/);
    // Before building, the same summary is from the sheet's clock and says "about".
    const before = describeTx({ kind: "take", offer }, config, ctx);
    expect(before.doneText).not.toBe(d.doneText);
  });

  it("QA-3: notice says the due date it creates, on both sides of the notice date", () => {
    const p = view("lender-running");
    const opened = p.openedAt ?? 0;
    const term = p.terms.termMs;
    const notice = p.clock?.noticeMs ?? config.settings.noticeMs;
    const next = opened + Math.ceil((MOCK_NOW - opened + 1) / term) * term;
    const noticeBy = next - notice;
    const early = describeTx(
      { kind: "giveNotice", position: p, as: "lender" },
      config,
      {
        ...ctx,
        now: noticeBy - 1,
      },
    );
    expect(early.sentences[1]).toContain(
      `repay by about ${formatWhen(next, config.dayMs)}`,
    );
    expect(early.lines).toContainEqual({
      label: "Repay by",
      value: `about ${formatWhen(next, config.dayMs)}`,
    });
    const late = describeTx(
      { kind: "giveNotice", position: p, as: "lender" },
      config,
      {
        ...ctx,
        now: noticeBy + 1,
        validTo: noticeBy + 1,
      },
    );
    expect(late.doneText).toBe(
      `Notice given. Repay by ${formatWhen(next + term, config.dayMs)}.`,
    );
  });

  it("UC7: a claim with a payout address sends the ADA there; without, it waits for Close", () => {
    const own = describeTx(
      { kind: "claim", position: view("lender-claimable") },
      config,
      ctx,
    );
    expect(own.doneText).toMatch(/Close the position to collect/);
    const p = view("lender-claimable");
    const tagged = describeTx(
      {
        kind: "claim",
        position: { ...p, terms: { ...p.terms, proceedsTo: MOCK_PAYOUT } },
      },
      config,
      ctx,
    );
    expect(tagged.doneText).toMatch(/payout address/);
  });

  it("UC8: closing withdraws the last rewards with the treasury share; nothing left suggests waiting", () => {
    const withRewards = describeTx(
      { kind: "close", position: view("lender-collateral") },
      config,
      ctx,
    );
    expect(withRewards.sentences[1]).toMatch(
      /2 ADA\) are withdrawn; 1 ADA goes to the protocol/,
    );
    expect(withRewards.warning).toBeNull();
    const none = describeTx(
      { kind: "close", position: view("lender-paid-out") },
      config,
      ctx,
    );
    expect(none.warning).toMatch(/Rewards can still land/);
    expect(
      describeTx(
        { kind: "close", position: view("lender-waiting") },
        config,
        ctx,
      ).title,
    ).toBe("Close offer");
  });

  it("UC3: a withdrawal shows 10% (at least 1 ADA) to the treasury and warns on small amounts (EC-08)", () => {
    const d = describeTx({ kind: "withdraw", position: lent }, config, ctx);
    expect(d.sentences[1]).toMatch(/^1 ADA goes to the protocol treasury/);
    expect(d.warning).toMatch(/Small withdrawal/);
    const big = {
      ...lent,
      stake: { ...lent.stake, withdrawableLovelace: 50_000_000n },
    };
    expect(
      describeTx({ kind: "withdraw", position: big }, config, ctx).warning,
    ).toBeNull();
  });

  it("UC9: transferring warns about custom payouts, and only then", () => {
    const custom = describeTx(ACTIONS[8]!, config, ctx); // eslint-disable-line @typescript-eslint/no-non-null-assertion -- fixed list
    expect(custom.warning).toMatch(/custom payout address/);
    // spec/v1.md section 5 (Transfer): the exact warning wording.
    expect(custom.warning).toMatch(
      /keeps paying the old address until the new holder changes it/,
    );
    const plain = describeTx(
      {
        kind: "transfer",
        position: loan,
        side: "borrower",
        unit: "u",
        to: MOCK_PAYOUT,
      },
      config,
      ctx,
    );
    expect(plain.warning).toBeNull();
    expect(plain.sentences.join(" ")).toMatch(/permanent/);
  });
});

describe("runTx", () => {
  it("builds, signs and submits, reporting each step", async () => {
    const steps: string[] = [];
    const sent = await runTx(
      { kind: "take", offer },
      { builders: mockTxBuilders(), api, wallet: wallet() },
      hooks(steps),
    );
    expect(sent).toEqual({
      txHash: MOCK_TX_HASH,
      positionId: offer.id,
      validTo: null,
    });
    expect(steps).toEqual(["building", "signing", "submitting"]);
  });

  it("routes each action to its builder", async () => {
    const calls: string[] = [];
    const built: BuiltTx = {
      cbor: "84",
      positionId: "p",
      validFrom: null,
      validTo: null,
    };
    const spy = (name: keyof TxBuilders) =>
      vi.fn(() => {
        calls.push(name);
        return Promise.resolve(built);
      });
    const builders: TxBuilders = {
      create: spy("create"),
      take: spy("take"),
      repay: spy("repay"),
      claim: spy("claim"),
      giveNotice: spy("giveNotice"),
      setPayouts: spy("setPayouts"),
      close: spy("close"),
      withdraw: spy("withdraw"),
      changePool: spy("changePool"),
      changeVote: spy("changeVote"),
      transfer: spy("transfer"),
    };
    const w = await walletInputs(wallet());
    for (const a of ACTIONS) await buildTx(builders, w, a);
    expect(calls).toEqual(ACTIONS.map((a) => a.kind));
    expect(builders.take).toHaveBeenCalledWith(w, {
      positionId: offer.id,
      drep: null,
    });
    expect(builders.giveNotice).toHaveBeenCalledWith(w, {
      positionId: view("lender-running").id,
      as: "lender",
    });
    expect(builders.transfer).toHaveBeenCalledWith(w, {
      positionId: lent.id,
      unit: lent.units.lender,
      to: MOCK_PAYOUT,
    });
  });

  it("stops before signing when the wallet has no collateral", async () => {
    const signTx = vi.fn();
    await expect(
      runTx(
        { kind: "repay", position: loan },
        {
          builders: mockTxBuilders(),
          api,
          wallet: wallet({
            getCollateral: () => Promise.resolve(undefined),
            signTx,
          }),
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
        { kind: "repay", position: loan },
        {
          builders: mockTxBuilders(),
          api,
          wallet: wallet({
            signTx: () => Promise.reject(new Error("declined")),
          }),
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
        { kind: "repay", position: loan },
        {
          builders: mockTxBuilders(),
          api,
          wallet: wallet({
            signTx: (tx) => {
              alive = false;
              return Promise.resolve(`${tx}ff`);
            },
          }),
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
      { kind: "repay", position: loan },
      {
        builders: mockTxBuilders(),
        api,
        wallet: wallet({ signTx: () => Promise.resolve(signed) }),
      },
      hooks(),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SubmitOutcomeUnknown);
    expect((err as SubmitOutcomeUnknown).txHash).toMatch(/^[0-9a-f]{64}$/);
    expect((err as SubmitOutcomeUnknown).built).toEqual({
      positionId: loan.id,
      validTo: null,
    });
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
        { kind: "repay", position: loan },
        { builders: mockTxBuilders(), api, wallet: wallet() },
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
  it("is indexed once the position lists the transaction as an event", async () => {
    const first = eventsOf(loan)[0]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion -- every fixture has a "created" event
    expect(
      await isIndexed(api, { name: loan.id, txHash: first.txHash })(),
    ).toBe(true);
    expect(await isIndexed(api, { name: loan.id, txHash: "nope" })()).toBe(
      false,
    );
  });

  it("is never indexed without a position id", async () => {
    expect(await isIndexed(api, { name: null, txHash: MOCK_TX_HASH })()).toBe(
      false,
    );
  });
});
