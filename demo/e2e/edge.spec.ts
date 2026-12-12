// Edge cases of spec section 10 that STATE_MACHINES.md section 6 puts on the e2e layer.
import { validNoticeDue } from "../src/checks.js";
import { DEVNET_CLOCK } from "../src/clock.js";
import { e2eLabel } from "../src/wallets.js";
import { chainFor, expect, specTest } from "./fixtures.js";
import {
  cfg,
  freshPrice,
  MINUTE,
  priceControlled,
  rest,
  stalePrice,
  waitFor,
  waitPhase,
} from "./support.js";
import {
  act,
  ACTIONS,
  confirmSheet,
  confirmSheetFails,
  DONE,
  ERRORS,
  openBorrow,
  pageFor,
} from "./ui.js";

const test = specTest("edge");

test("EC-01 SM-T04 @price: a stale price stops Take with a retry message; fresh again, it passes", async ({
  borrower,
}) => {
  test.skip(
    !priceControlled,
    "a stale price needs the side profile's price keeper (DEMO_PROFILE=side)",
  );
  test.setTimeout(8 * MINUTE);
  const chain = await chainFor("edge");
  const id = await chain.offer({ amountUsdc: 110, termMs: 30 * MINUTE });
  await stalePrice();
  try {
    await openBorrow(borrower, id);
    await confirmSheetFails(borrower, /^Borrow/, ERRORS.priceStale);
    expect((await rest.position(id))?.state).toBe("offer");
  } finally {
    await freshPrice();
  }
  await openBorrow(borrower, id);
  await confirmSheet(borrower, /^Borrow/, DONE.borrow);
  await waitFor(id, (v) => v?.state === "active", MINUTE, "the loan");
});

test("EC-03: two borrowers race for one offer; the second is told it was taken", async ({
  borrower,
  browser,
}) => {
  const chain = await chainFor("edge");
  const id = await chain.offer({ amountUsdc: 111, termMs: 30 * MINUTE });
  const second = await pageFor(browser, cfg.frontendUrl, e2eLabel("edge", "borrower 2"));
  try {
    await openBorrow(borrower, id);
    await openBorrow(second, id);
    await confirmSheet(borrower, /^Borrow/, DONE.borrow);
    await waitFor(id, (v) => v?.state === "active", MINUTE, "the first loan");
    await confirmSheetFails(second, /^Borrow/, ERRORS.gone);
    const v = await rest.position(id);
    expect(v?.holders.borrower).toBe(chain.address("borrower"));
  } finally {
    await second.context().close();
  }
});

test("@full EC-06 SM-N03: notice lands on the first period end at least notice_ms away", async ({
  lender,
}) => {
  const chain = await chainFor("edge");
  // Term = notice = 2 min: whenever notice is given, the period end it lands on is a later one.
  const loan = await chain.loan({ amountUsdc: 112, termMs: 2 * MINUTE, end: "renewable" });
  const nextEnd = loan.renewal?.nextPeriodEnd ?? 0;
  const noticeAt = Date.now();
  await act(lender, loan.id, "Lender side", ACTIONS.notice, { done: DONE.notice });
  const v = await waitFor(loan.id, (p) => p?.due !== null, MINUTE, "the notice");
  const due = v.due ?? 0;
  expect(validNoticeDue(due, loan.openedAt ?? 0, 2 * MINUTE, noticeAt, DEVNET_CLOCK.noticeMs)).toBe(
    true,
  );
  // Too late for the period end that was next when the test started: it moved on.
  expect(due).toBeGreaterThan(nextEnd);
});

test("@full EC-07 NP-10: Keep lending whose date has passed ends at repayment instead of reposting", async ({
  borrower,
}) => {
  test.setTimeout(8 * MINUTE);
  const chain = await chainFor("edge");
  // until = 90 s after the offer; a 3 minute term opens its window no sooner than 2 min after Take.
  const loan = await chain.loan({
    amountUsdc: 113,
    termMs: 3 * MINUTE,
    end: "keepLending",
    keepLendingMs: 90_000,
  });
  const until = loan.terms.end.kind === "keepLending" ? loan.terms.end.until : 0;
  expect(loan.repayFrom ?? 0).toBeGreaterThan(until);
  await waitPhase(loan.id, ["repay-window", "grace"], 5 * MINUTE);
  await act(borrower, loan.id, "Borrower side", ACTIONS.repay, { done: DONE.repay });
  const v = await waitFor(loan.id, (p) => p?.state !== "active", MINUTE, "the repayment");
  expect(v.state).toBe("ended");
  expect(v.cycle).toBe(0);
  expect(v.holds).toBe("proceeds");
});

test("@full EC-13 SM-G05: pause blocks only Create and Take", () => {
  // Pausing Settings needs a Settings propose/apply builder that the frozen SDK API does not
  // list (INTERFACES.md 3.4). Requested in docs/v1/status/demo.md (IR-3); covered by dn/flows
  // until then. Fails loudly rather than passing silently.
  test.fixme(true, "needs the SDK's Settings propose/apply (interface request IR-3)");
});
