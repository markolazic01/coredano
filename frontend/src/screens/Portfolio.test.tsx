import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  loansFixture,
  MOCK_ADDRESS,
  offersFixture,
} from "../lib/api/mocks/fixtures";
import { trackedStore } from "../lib/tx/machine";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, NOW, renderApp } from "../test/render";

setupMockServer();

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const borrowLoan = (
  repayFrom: number,
  defaultFrom: number,
  status = "active",
  name = "b".repeat(64),
) => ({
  ...loansFixture.asBorrower[0],
  name,
  openedAt: iso(NOW - 10 * DAY),
  repayFrom: iso(repayFrom),
  defaultFrom: iso(defaultFrom),
  status,
});
const lendLoan = (
  defaultFrom: number,
  status = "active",
  name = "c".repeat(64),
) => ({
  ...loansFixture.asLender[0],
  name,
  lender: { ...loansFixture.asLender[0]?.lender, address: MOCK_ADDRESS },
  openedAt: iso(NOW - 40 * DAY),
  repayFrom: iso(defaultFrom - 10 * DAY),
  defaultFrom: iso(defaultFrom),
  status,
});
const serve = (
  asBorrower: unknown[],
  asLender: unknown[],
  offers: unknown[] = [],
) => {
  server.use(
    http.get(`${TEST_API}/api/loans`, () =>
      HttpResponse.json({ asBorrower, asLender }),
    ),
    http.get(`${TEST_API}/api/offers`, () => HttpResponse.json({ offers })),
  );
};

describe("Portfolio", () => {
  it("without a wallet: asks to connect", async () => {
    renderApp("/portfolio");
    expect(
      await screen.findByText(
        "Connect your wallet to see your loans and offers.",
      ),
    ).toBeInTheDocument();
  });

  it("empty: no loans yet, browse offers", async () => {
    serve([], []);
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(await screen.findByText("No loans yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse offers" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("before the window: countdown, disabled 'Repay opens {date}', calendar, health in words", async () => {
    serve([borrowLoan(NOW + 12 * DAY, NOW + 22 * DAY)], []);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const section = await screen.findByRole("region", { name: "Borrowing" });
    expect(
      within(section).getByRole("button", { name: "Repay opens 23 Dec" }),
    ).toBeDisabled();
    expect(
      within(section).getByRole("button", { name: "Add to calendar" }),
    ).toBeEnabled();
    expect(section).toHaveTextContent("Repay window opens in 12 days");
    expect(section).toHaveTextContent(
      /Comfortable: ADA worth \d\.\d× the debt/,
    );
    expect(
      within(section).getByRole("img", { name: /Loan timeline/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/next repay window opens 23 Dec/),
    ).toBeInTheDocument();
  });

  it("window open: in Needs action with Repay", async () => {
    serve([borrowLoan(NOW - DAY, NOW + 3 * DAY)], []);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const section = await screen.findByRole("region", { name: "Needs action" });
    expect(section).toHaveTextContent("Window open · 3 d left");
    await userEvent.click(
      within(section).getByRole("button", { name: /^Repay [\d,.]+ tUSDC$/ }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Pay back [\d,.]+ tUSDC, get your 2,500 ADA back\./,
    );
  });

  it("the window closes on the clock even if the backend still says repay-window (LOAN-1)", async () => {
    serve([borrowLoan(NOW - 10 * DAY, NOW - 1, "repay-window")], []);
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(
      await screen.findByText("Window closed. The lender can claim your ADA."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Repay/ }),
    ).not.toBeInTheDocument();
  });

  it("lender: a defaulted loan needs a Claim; an active one shows rewards so far", async () => {
    serve(
      [],
      [
        lendLoan(NOW - 1, "claimable"),
        lendLoan(NOW + 30 * DAY, "active", "d".repeat(64)),
      ],
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    const action = await screen.findByRole("region", { name: "Needs action" });
    expect(
      within(action).getByRole("button", { name: "Claim 2,500 ADA" }),
    ).toBeInTheDocument();
    const lending = screen.getByRole("region", { name: "Lending" });
    expect(lending).toHaveTextContent(/\+[\d.]+ ADA rewards so far/);
  });

  it("history is collapsed and keeps the closed loans", async () => {
    serve([borrowLoan(NOW - 30 * DAY, NOW - 20 * DAY, "repaid")], []);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const history = await screen.findByText("History · 1");
    expect(history.closest("details")).not.toHaveAttribute("open");
    expect(
      screen.getByText(/Repaid [\d,]+ tUSDC · got 2,500 ADA back/),
    ).toBeInTheDocument();
  });

  it("an open offer cancels inline", async () => {
    serve([], [], [offersFixture[4]]);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const lending = await screen.findByRole("region", { name: "Lending" });
    expect(lending).toHaveTextContent("Open offer");
    await userEvent.click(
      within(lending).getByRole("button", { name: "Cancel" }),
    );
    expect(
      within(lending).getByRole("button", { name: "Yes, withdraw" }),
    ).toBeInTheDocument();
  });

  it("a pending transaction locks the card's action (TX-2)", async () => {
    const loan = borrowLoan(NOW - DAY, NOW + 3 * DAY);
    trackedStore.save(sessionStorage, [
      {
        txHash: "e".repeat(64),
        kind: "repay",
        name: loan.name,
        title: "Repay",
        doneText: "Repaid.",
        submittedAt: NOW,
        deadline: NOW + 3_600_000,
        status: "confirming",
        dismissed: false,
      },
    ]);
    serve([loan], []);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const section = await screen.findByRole("region", { name: "Needs action" });
    await waitFor(() => {
      expect(within(section).getByText("Pending")).toBeInTheDocument();
    });
    expect(
      within(section).queryByRole("button", { name: /^Repay/ }),
    ).not.toBeInTheDocument();
  });

  it("error: plain cause and Retry", async () => {
    server.use(
      http.get(`${TEST_API}/api/loans`, () =>
        HttpResponse.json(
          { error: { code: "x", message: "Loans are down." } },
          { status: 500 },
        ),
      ),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loans are down.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
