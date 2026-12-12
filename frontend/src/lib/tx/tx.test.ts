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
import { formatSpan, formatWhen, shortAddress } from "../format";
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

/** The value of the row with this label, in the rows or the done rows. */
const row = (rows: { label: string; value: string }[], label: string) =>
  rows.find((r) => r.label === label)?.value;
const allText = (d: ReturnType<typeof describeTx>) =>
  [
    d.title,
    d.doneText,
    d.walletHint,
    d.warning ?? "",
    d.warningTip ?? "",
    ...[...d.rows, ...d.doneRows, ...d.lines].map(
      (r) => `${r.label} ${r.value} ${r.tip ?? ""}`,
    ),
  ].join(" ");

describe("describeTx: what the user signs, as label / value rows (spec 7, UC1-UC9)", () => {
  it("covers every action with a title, a few short rows, a wallet hint and a done line", () => {
    expect(ACTIONS.map((a) => a.kind).sort()).toEqual([...TX_KINDS].sort());
    for (const a of ACTIONS) {
      const d = describeTx(a, config, ctx);
      expect(d.title.length).toBeGreaterThan(0);
      expect(d.rows.length, a.kind).toBeGreaterThan(0);
      expect(d.rows.length, a.kind).toBeLessThanOrEqual(6);
      expect(d.walletHint).toMatch(/Check your wallet/);
      expect(d.doneText.length).toBeGreaterThan(0);
      // Owner decision (12 Dec): labels of 1-3 words, no facts strung together with dots.
      for (const r of [...d.rows, ...d.doneRows, ...d.lines]) {
        expect(r.label.split(" ").length, r.label).toBeLessThanOrEqual(3);
        expect(r.value, r.label).not.toMatch(/ · /);
      }
    }
  });

  it("UC2: the pre-sign rows say lock, get, repay, window, no interest, no liquidation; one warning line", () => {
    const d = describeTx({ kind: "take", offer }, config, ctx);
    const w = windowAtTake(MOCK_NOW, offer.terms.termMs, config.settings);
    expect(w.due).toBe(MOCK_NOW + 90 * 86_400_000);
    expect(d.rows.map((r) => r.label)).toEqual([
      "You lock",
      "You get",
      "You repay",
      "Repay window",
      "Interest",
      "Liquidation",
    ]);
    expect(row(d.rows, "You lock")).toBe("2,419 ADA");
    expect(row(d.rows, "You get")).toBe("500 tUSDC");
    expect(row(d.rows, "You repay")).toBe("500 tUSDC");
    expect(row(d.rows, "Repay window")).toBe("4–14 Mar 2027");
    expect(row(d.rows, "Interest")).toBe("None");
    expect(row(d.rows, "Liquidation")).toBe("None");
    // Before building, the tip says the window counts from the chain's opened time (QA-2).
    expect(d.rows[3]?.tip).toMatch(/No early repayment.*chain opens the loan/);
    expect(d.rows[5]?.tip).toMatch(/staking rewards go to the lender/);
    expect(d.warning).toBe("Miss the window and the ADA goes to the lender.");
    expect(d.doneText).toBe("Loan open.");
    expect(row(d.doneRows, "Repay window")).toBe("4–14 Mar 2027");
    expect(d.repayWindow).toEqual({
      from: w.due - 7 * 86_400_000,
      to: w.due + 3 * 86_400_000,
    });
  });

  it("UC2/UC6: a renewable offer has no date until notice, and no calendar window", () => {
    const d = describeTx(
      { kind: "take", offer: offerRow("book-renewable") },
      config,
      ctx,
    );
    expect(row(d.rows, "Renews every")).toBe("180 days");
    expect(row(d.rows, "Repay window")).toBeUndefined();
    expect(row(d.doneRows, "Renews every")).toBe("180 days");
    expect(d.repayWindow).toBeNull();
  });

  it("UC2: without a fresh quote the lock is priced at signing", () => {
    const d = describeTx(
      { kind: "take", offer: { ...offer, quote: null } },
      config,
      ctx,
    );
    expect(row(d.rows, "You lock")).toBe("Set at signing");
  });

  it("UC1: posting says the offer is live and waits for a borrower", () => {
    const d = describeTx(CREATE, config, ctx);
    expect(d.doneText).toBe("Offer live. Waiting for a borrower.");
    expect(row(d.rows, "You lend")).toBe("500 tUSDC");
    expect(row(d.rows, "Term")).toBe("90 days");
    expect(row(d.lines, "Rewards to")).toBe("Lender token holder");
    expect(row(d.lines, "Your share")).toBe("90% of rewards");
  });

  it("UC5: repaying a keep-lending loan before `until` says it goes back on offer; after, the loan ends", () => {
    const keep = view("borrower-soon");
    const before = describeTx({ kind: "repay", position: keep }, config, ctx);
    expect(row(before.rows, "Then")).toBe("Back on offer");
    const after = describeTx({ kind: "repay", position: keep }, config, {
      ...ctx,
      now: MOCK_NOW + 365 * 86_400_000,
    });
    expect(row(after.rows, "Then")).toBe("Loan ends");
  });

  it("UC4: repaying burns the borrower token", () => {
    const d = describeTx({ kind: "repay", position: loan }, config, ctx);
    expect(d.rows.find((r) => r.label === "Then")?.tip).toMatch(
      /borrower token is burned/,
    );
  });

  it("no summary mentions the vote, a DRep or a stake pool (owner decision, 12 Dec)", () => {
    for (const a of ACTIONS) {
      const text = allText(describeTx(a, config, ctx));
      expect(text, a.kind).not.toMatch(/vote|drep|abstain|stake pool/i);
    }
  });

  it("QA-2: the done rows use the chain's opened_at (the Take's upper bound), not when the sheet opened", () => {
    const openedAt = MOCK_NOW + 20 * 86_400_000;
    const d = describeTx({ kind: "take", offer }, config, {
      ...ctx,
      validTo: openedAt,
    });
    const w = windowAtTake(openedAt, offer.terms.termMs, config.settings);
    expect(row(d.doneRows, "Repay window")).toBe(
      formatSpan(w.from, w.to, config.dayMs),
    );
    expect(d.repayWindow).toEqual({ from: w.from, to: w.to });
    expect(d.rows[3]?.tip).not.toMatch(/may shift/);
    // Before building, the same summary is from the sheet's clock.
    const before = describeTx({ kind: "take", offer }, config, ctx);
    expect(row(before.doneRows, "Repay window")).not.toBe(
      row(d.doneRows, "Repay window"),
    );
  });

  it("the devnet shows the window as one value to the minute (owner decision, 12 Dec)", () => {
    const dev = { ...config, dayMs: 60_000 };
    const at = Date.parse("2026-12-12T21:00:30Z");
    const short = {
      ...offer,
      terms: { ...offer.terms, termMs: 43 * 60_000 },
    };
    const d = describeTx({ kind: "take", offer: short }, dev, {
      ...ctx,
      now: at,
      validTo: at,
    });
    const w = windowAtTake(at, short.terms.termMs, dev.settings);
    expect(row(d.rows, "Repay window")).toBe(formatSpan(w.from, w.to, 60_000));
    expect(row(d.rows, "Repay window")).toMatch(
      /^\d{1,2} \w{3}, \d\d:\d\d(–| UTC – \d{1,2} \w{3}, )\d\d:\d\d UTC$/,
    );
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
    expect(row(early.rows, "Repay by")).toBe(formatWhen(next, config.dayMs));
    expect(early.rows[0]?.tip).toMatch(
      /counted from when the chain includes it/,
    );
    const late = describeTx(
      { kind: "giveNotice", position: p, as: "lender" },
      config,
      {
        ...ctx,
        now: noticeBy + 1,
        validTo: noticeBy + 1,
      },
    );
    expect(late.doneText).toBe("Notice given.");
    expect(row(late.doneRows, "Repay by")).toBe(
      formatWhen(next + term, config.dayMs),
    );
  });

  it("UC7: a claim with a payout address sends the ADA there; without, it waits for Close", () => {
    const own = describeTx(
      { kind: "claim", position: view("lender-claimable") },
      config,
      ctx,
    );
    expect(row(own.rows, "Goes to")).toBe("This position");
    expect(row(own.doneRows, "Next")).toBe("Close to collect");
    const p = view("lender-claimable");
    const tagged = describeTx(
      {
        kind: "claim",
        position: { ...p, terms: { ...p.terms, proceedsTo: MOCK_PAYOUT } },
      },
      config,
      ctx,
    );
    expect(row(tagged.doneRows, "Sent to")).toBe(shortAddress(MOCK_PAYOUT));
  });

  it("UC8: closing withdraws the last rewards with the treasury share; nothing left suggests waiting", () => {
    const withRewards = describeTx(
      { kind: "close", position: view("lender-collateral") },
      config,
      ctx,
    );
    expect(row(withRewards.rows, "Rewards")).toBe("2 ADA");
    expect(withRewards.rows.find((r) => r.label === "Rewards")?.tip).toBe(
      "1 ADA of it goes to the protocol.",
    );
    expect(withRewards.warning).toBeNull();
    const none = describeTx(
      { kind: "close", position: view("lender-paid-out") },
      config,
      ctx,
    );
    expect(none.warning).toMatch(/More rewards may still land/);
    expect(none.warningTip).toMatch(/Rewards can still land/);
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
    expect(row(d.rows, "Protocol share")).toBe("1 ADA");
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
    // spec/v1.md section 5 (Transfer): a custom payout keeps paying the old address until the
    // new holder changes it; sending to a wrong address is permanent.
    const payouts = custom.rows.find((r) => r.label === "Custom payouts");
    expect(payouts?.value).toBe("Keeps paying the old address");
    expect(payouts?.tip).toMatch(/until the new holder changes/i);
    expect(custom.warning).toMatch(/permanent/);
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
    expect(
      plain.rows.find((r) => r.label === "Custom payouts"),
    ).toBeUndefined();
    expect(plain.warning).toMatch(/permanent/);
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
