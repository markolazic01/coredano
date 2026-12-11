import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  configFixture,
  MOCK_ADDRESS,
  offersFixture,
} from "../lib/api/mocks/fixtures";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, renderApp } from "../test/render";

setupMockServer();

const fail = (path: string) => {
  server.use(
    http.get(`${TEST_API}${path}`, () =>
      HttpResponse.json(
        { error: { code: "boom", message: "The server broke." } },
        { status: 500 },
      ),
    ),
  );
};

describe("How it works", () => {
  it("shows the flow, the roles and the cost per year from the staking yield", async () => {
    renderApp("/");
    expect(
      await screen.findByRole("list", { name: "How a loan works" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Lender" })).toBeInTheDocument();
    expect(
      screen.getByRole("img", {
        name: "Borrower's cost per year by loan size",
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/last 10 epochs \(2\.\d\d% a year\)/),
    ).toBeInTheDocument();
  });
});

describe("without an ADA price", () => {
  it.each(["/borrow", "/lend"])(
    "%s says the price is not there yet",
    async (path) => {
      server.use(
        http.get(`${TEST_API}/api/config`, () =>
          HttpResponse.json({ ...configFixture, adaUsd: null }),
        ),
      );
      renderApp(path);
      expect(
        await screen.findByText(/The ADA price is not available yet/),
      ).toBeInTheDocument();
    },
  );
});

describe("Borrow", () => {
  it("quotes the closest offer in big plain numbers", async () => {
    renderApp("/borrow");
    expect(await screen.findAllByText("496 tUSDC")).toHaveLength(2);
    expect(screen.getByText("2,000 ADA")).toBeInTheDocument();
    expect(screen.getByText("Never")).toBeInTheDocument();
    expect(screen.getByText("10 Jan 2027")).toBeInTheDocument();
    expect(
      await screen.findByRole("img", { name: /ADA price in US dollars/ }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/Typical DeFi loan liquidated below \$0\.31/).length,
    ).toBeGreaterThan(0);
  });

  it("follows the loan size and opens the review", async () => {
    renderApp("/borrow", { wallet: fakeWallet() });
    await screen.findAllByText("496 tUSDC");
    await userEvent.click(screen.getByRole("button", { name: "50%" }));
    expect(await screen.findAllByText("465 tUSDC")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Borrow" }));
    const dialog = await screen.findByRole("dialog", { name: "Borrow" });
    expect(within(dialog).getByText("1,500 ADA")).toBeInTheDocument();
  });

  it("says so when no offer fits, and cannot borrow", async () => {
    renderApp("/borrow");
    await screen.findAllByText("496 tUSDC");
    await userEvent.selectOptions(screen.getByLabelText("Term"), "90 days");
    await userEvent.click(screen.getByRole("button", { name: "50%" }));
    expect(
      await screen.findByText(/No offer for this loan size and term yet/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Borrow" })).toBeDisabled();
  });

  it("shows a plain error when the offers fail to load", async () => {
    fail("/api/offers");
    renderApp("/borrow");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server broke.",
    );
  });
});

describe("My loans", () => {
  it("asks for a wallet first", async () => {
    renderApp("/loans");
    expect(
      await screen.findByText("Connect a wallet to see your loans."),
    ).toBeInTheDocument();
  });

  it("lists loans by side with the action each allows", async () => {
    renderApp("/loans", { wallet: fakeWallet() });
    expect(
      await screen.findByRole("table", { name: "You borrowed" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Repay" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Claim ADA" })).toHaveLength(
      1,
    );
    expect(
      await screen.findByRole("table", { name: "Your open offers" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Repay" }));
    expect(
      await screen.findByRole("dialog", { name: "Repay" }),
    ).toBeInTheDocument();
  });

  it("cancels an open offer through the review", async () => {
    renderApp("/loans", { wallet: fakeWallet() });
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Cancel offer" }),
    ).toBeInTheDocument();
  });

  it("asks for the lender's own offers, so expired ones can still be cancelled", async () => {
    const expired = {
      ...offersFixture[0],
      // The wallet's other address, and past its expiry: the market hides it.
      lender: { ...offersFixture[0]?.lender, address: "addr_test1other" },
      expiresAt: "2020-01-01T00:00:00.000Z",
    };
    server.use(
      http.get(`${TEST_API}/api/offers`, ({ request }) =>
        HttpResponse.json({
          offers:
            new URL(request.url).searchParams.get("lender") === MOCK_ADDRESS
              ? [expired]
              : [],
        }),
      ),
    );
    renderApp("/loans", { wallet: fakeWallet() });
    expect(
      await screen.findByRole("button", { name: "Cancel" }),
    ).toBeInTheDocument();
  });

  it("shows empty tables plainly", async () => {
    server.use(
      http.get(`${TEST_API}/api/loans`, () =>
        HttpResponse.json({ asBorrower: [], asLender: [] }),
      ),
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json({ offers: [] }),
      ),
    );
    renderApp("/loans", { wallet: fakeWallet() });
    expect(
      await screen.findByText("You borrowed: none yet."),
    ).toBeInTheDocument();
    expect(screen.getByText("You lent: none yet.")).toBeInTheDocument();
    expect(
      await screen.findByText("Your open offers: none."),
    ).toBeInTheDocument();
  });
});

describe("Lend", () => {
  it("shows what the lender earns and the borrower locks", async () => {
    renderApp("/lend");
    expect(await screen.findByText(/^5\.\d\d% per year$/)).toBeInTheDocument();
    expect(screen.getByText("2,016 ADA")).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: "Another address (planned)" }),
    ).toBeDisabled();
    expect(screen.getByRole("radio", { name: "My wallet" })).toBeChecked();
    expect(
      await screen.findByRole("img", {
        name: /staking yield per year, for each of the last 10/,
      }),
    ).toBeInTheDocument();
  });

  it("blocks an amount below the minimum", async () => {
    renderApp("/lend");
    const amount = await screen.findByLabelText("Amount to lend (tUSDC)");
    await userEvent.clear(amount);
    await userEvent.type(amount, "0.5");
    expect(screen.getByRole("button", { name: "Create offer" })).toBeDisabled();
    expect(amount).toHaveAttribute("aria-invalid", "true");
  });

  it("reviews the offer before signing and lists my loans", async () => {
    renderApp("/lend", { wallet: fakeWallet() });
    expect(
      await screen.findByRole("table", { name: "Loans you made" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create offer" }));
    const dialog = await screen.findByRole("dialog", { name: "Offer a loan" });
    expect(within(dialog).getAllByText("500 tUSDC")).toHaveLength(2);
  });
});

describe("Market", () => {
  it("shows the stats, the chart and every offer", async () => {
    renderApp("/market");
    expect(screen.getAllByText("Loading…").length).toBeGreaterThan(0);
    expect(await screen.findByText("Open loans")).toBeInTheDocument();
    expect(
      await screen.findByRole("img", {
        name: "tUSDC on offer for each loan size",
      }),
    ).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Open offers" });
    expect(within(table).getAllByRole("row")).toHaveLength(
      offersFixture.length + 1,
    );
  });

  it("says so when there are no offers", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json({ offers: [] }),
      ),
    );
    renderApp("/market");
    expect(await screen.findByText("No offers yet.")).toBeInTheDocument();
  });

  it("shows a plain error when the stats fail", async () => {
    fail("/api/stats");
    renderApp("/market");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server broke.",
    );
  });
});

describe("Crash test", () => {
  it("liquidates the typical loan at −50% while YieldLoan stays safe", async () => {
    renderApp("/crash-test");
    const slider = await screen.findByLabelText(/ADA price drop/);
    expect(screen.getByText("Safe for now")).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: "45" } });
    expect(screen.getByText("Safe for now")).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: "50" } });
    expect(screen.getByText("Liquidated")).toBeInTheDocument();
    expect(screen.getByText("Safe")).toBeInTheDocument();
    expect(await screen.findByText("$0.62 → $0.31")).toBeInTheDocument();
  });
});
