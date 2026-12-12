// UC3. During the loan (spec 10, UC3): rewards accrue to the position's stake script about 4
// devnet epochs after the collateral lands; the lender side withdraws them with 10% to the
// treasury; the lender side changes the pool and the payouts; the borrower side changes the
// vote. Each power belongs to one side only (NP-14, NP-15).
import { treasuryMinimum } from "../src/checks.js";
import { chainFor, expect, specTest } from "./fixtures.js";
import { cfg, MINUTE, rest, waitFor } from "./support.js";
import { act, ACTIONS, actionButton, DONE, expectNoAction, gotoPosition, side } from "./ui.js";

const test = specTest("uc3");
test.describe.configure({ mode: "serial" });

/** The rewards loan is opened first, so its rewards accrue while the other tests run. */
let rewarding = "";
test.beforeAll(async () => {
  const chain = await chainFor("uc3");
  rewarding = (await chain.loan({ amountUsdc: 30, ratioBps: 40_000, termMs: 90 * MINUTE })).id;
});

test("@full UC3 SM-P01 SM-P02: the lender side changes payouts; nothing else in the datum moves", async ({
  lender,
  borrower,
}) => {
  const chain = await chainFor("uc3");
  const before = await chain.loan({ amountUsdc: 31, termMs: 30 * MINUTE });
  await act(lender, before.id, "Lender side", ACTIONS.payouts, {
    fill: async (sheet) => {
      await sheet.getByRole("textbox", { name: "Send rewards to" }).fill(chain.address("buyer"));
    },
  });
  const after = await waitFor(
    before.id,
    (v) => v?.terms.rewardsTo === chain.address("buyer"),
    MINUTE,
    "payouts",
  );
  expect(after.terms.proceedsTo).toBeNull();
  // SM-P02 / NP-08: terms other than the payouts, cycle, collateral and value are unchanged.
  expect({ ...after.terms, rewardsTo: null }).toEqual({ ...before.terms, rewardsTo: null });
  expect([after.cycle, after.collateralLovelace, after.due, after.value]).toEqual([
    before.cycle,
    before.collateralLovelace,
    before.due,
    before.value,
  ]);
  // SM-P01 fails for the borrower side.
  await gotoPosition(borrower, before.id);
  await expectNoAction(borrower, "Lender side", ACTIONS.payouts);
  await expectNoAction(borrower, "Borrower side", ACTIONS.payouts);
});

test("UC3 SM-S02 NP-15: the lender side changes the pool; the borrower side cannot", async ({
  lender,
  borrower,
}) => {
  const pools = (await (await fetch(`${cfg.backendUrl}/api/pools`)).json()) as {
    pools?: { id: string }[];
  };
  const current = (await rest.position(rewarding))?.stake.pool ?? null;
  const other = pools.pools?.find((p) => p.id !== current)?.id;
  if (other === undefined) {
    // A one-pool devnet (Yaci's default): the loan already delegates to the only pool, so the
    // lender side is offered the form but nothing to change to. The pool change itself is
    // proven on chain by the stake script tests and the SDK model (SM-S02).
    await gotoPosition(lender, rewarding);
    await actionButton(lender, "Lender side", ACTIONS.pool).click();
    const form = side(lender, "Lender side").getByRole("form", { name: "Change pool" });
    await expect(form.getByRole("combobox", { name: "Stake pool" })).toContainText("(current)");
    await expect(form.getByRole("button", { name: /^Review/ })).toBeDisabled();
  } else {
    await act(lender, rewarding, "Lender side", ACTIONS.pool, {
      fill: async (form) => {
        await form.getByRole("combobox", { name: "Stake pool" }).selectOption(other);
      },
    });
    const v = await waitFor(rewarding, (p) => p?.stake.pool === other, MINUTE, "the pool change");
    expect(v.stake.pool).toBe(other);
  }
  await gotoPosition(borrower, rewarding);
  await expectNoAction(borrower, "Borrower side", ACTIONS.pool);
});

test("UC3 SM-S03 NP-14: the borrower side changes the vote; the lender side cannot", async ({
  lender,
  borrower,
}) => {
  await act(borrower, rewarding, "Borrower side", ACTIONS.vote, {
    fill: async (form) => {
      await form.getByRole("radio", { name: /^Abstain/ }).check();
    },
  });
  await waitFor(rewarding, (v) => v?.stake.drep === "abstain", MINUTE, "the vote change");
  await gotoPosition(lender, rewarding);
  await expectNoAction(lender, "Lender side", ACTIONS.vote);
});

test("UC3 SM-S06 SM-S08 NP-15: rewards arrive, the lender withdraws them, 10% goes to the treasury", async ({
  lender,
  borrower,
}) => {
  test.setTimeout(14 * MINUTE);
  // About 4 epochs of 60 s after the collateral lands (STATE_MACHINES.md lesson 7).
  await waitFor(
    rewarding,
    (v) => BigInt(v?.stake.withdrawableLovelace ?? "0") > 0n,
    9 * MINUTE,
    "staking rewards",
  );
  await gotoPosition(lender, rewarding);
  await expect(lender.getByText(/Rewards so far/)).toBeVisible();
  // NP-15: the borrower side never withdraws while rewards_to is None.
  await gotoPosition(borrower, rewarding);
  await expectNoAction(borrower, "Borrower side", ACTIONS.withdraw);

  expect(
    await act(lender, rewarding, "Lender side", ACTIONS.withdraw, { done: DONE.withdraw }),
  ).toMatch(DONE.withdraw);
  const stake = await rest.stake(rewarding);
  const [w] = stake.withdrawals;
  if (w === undefined) throw new Error("no withdrawal recorded");
  // SM-S08: at least ceil(10%), and at least 1 ADA as the SDK pays (EC-08).
  expect(BigInt(w.treasuryLovelace)).toBeGreaterThanOrEqual(
    treasuryMinimum(BigInt(w.lovelace), 1_000),
  );
  expect(BigInt(w.treasuryLovelace)).toBeGreaterThanOrEqual(1_000_000n);
});
