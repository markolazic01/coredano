// Lend (spec/v1.md 7; UC1, UC5, UC6): selectors with a live risk line from the
// back-test, the end-of-term choice, and the Advanced section.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  poolsFixture,
  configFixture,
  MOCK_LOAN_ADDRESS,
  MOCK_NEW_POSITION_ID,
  MOCK_PAYOUT,
} from "../lib/api/mocks/fixtures";
import type { NewTerms, WalletInputs } from "../lib/tx/builders";
import { mockTxBuilders } from "../lib/tx/builders";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { NOW, renderApp, richWallet } from "../test/render";

setupMockServer();

const DAY = 86_400_000;
const readout = () => screen.getByRole("region", { name: "Your offer" });
const risk = () => screen.getByTestId("risk-line");
const postButton = () =>
  within(readout()).getByRole("button", {
    name: /^(Post offer|Connect wallet)/,
  });
const msg = () => within(readout()).getByRole("status");
/** Long addresses are pasted, not typed key by key: typing ~110 keys outgrows the 5 s test
 * timeout on a loaded machine with coverage on. */
const paste = async (field: HTMLElement, text: string) => {
  await userEvent.click(field);
  await userEvent.paste(text);
};

async function ready() {
  await screen.findByRole("form", { name: "New offer" });
  await waitFor(() => {
    expect(screen.getByTestId("lock")).toHaveTextContent(
      /Borrower locks.*~[\d,]+ ADA/,
    );
  });
}

describe("Lend: the readout", () => {
  it("estimates the yield as staking rate × ratio, and quotes the lock at the published price", async () => {
    renderApp("/lend");
    await ready();
    expect(screen.getByTestId("yield")).toHaveTextContent(/^~6\.3%\/yr/);
    expect(
      within(readout()).getByRole("button", { name: "About the yield" }),
    ).toHaveAccessibleDescription(
      "In ADA, only while lent. 90% of staking rewards to you, 10% to the protocol.",
    );
    expect(screen.getByTestId("lock")).toHaveTextContent("~2,419 ADA");
    expect(
      within(screen.getByTestId("lock")).getByRole("button"),
    ).toHaveAccessibleDescription(
      "At 1 ADA = 0.62 tUSDC, set when they borrow.",
    );
    expect(readout()).toHaveTextContent("Your share90% of rewards");
    expect(readout()).toHaveTextContent("Term90 days");
  });

  it("the risk line follows the selectors (back-test table)", async () => {
    renderApp("/lend");
    await ready();
    const tip = () =>
      within(risk()).getByRole("button", { name: "About Risk" });
    expect(within(risk()).getByRole("definition")).toHaveTextContent(/^Safe$/);
    expect(tip()).toHaveAccessibleDescription(
      /^Covered unless ADA falls more than 66\.7% in the term\. Back-test since Apr 2018: [\d.]+% defaulted, worst fall [\d.]+%\.$/,
    );
    await userEvent.click(screen.getByRole("radio", { name: "250%" }));
    await userEvent.click(screen.getByRole("radio", { name: "180 days" }));
    expect(within(risk()).getByRole("definition")).toHaveTextContent(
      /^Aggressive$/,
    );
    expect(tip()).toHaveAccessibleDescription(
      /^Covered unless ADA falls more than 60% in the term/,
    );
    expect(screen.getByTestId("yield")).toHaveTextContent(/^~5\.3%\/yr/);
  });

  it("without a back-test row, says the yield alone", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({ ...configFixture, risk: [] }),
      ),
    );
    renderApp("/lend");
    await ready();
    expect(within(risk()).getByRole("definition")).toHaveTextContent(
      /^Custom terms$/,
    );
    expect(within(risk()).queryByRole("button")).toBeNull();
    expect(screen.getByTestId("yield")).toHaveTextContent(/^~6\.3%\/yr/);
  });
});

describe("Lend: the end of the term (UC1, UC5, UC6)", () => {
  it("three compact choices, Pay back by default, one hint line for the selected one", async () => {
    renderApp("/lend");
    await ready();
    const group = screen.getByRole("radiogroup", {
      name: "At the end of the term",
    });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["Pay back", "Keep lending", "Auto-renew"]);
    expect(
      within(group).getByRole("radio", { name: "Pay back" }),
    ).toBeChecked();
    expect(screen.getAllByTestId("end-hint")).toHaveLength(1);
    expect(screen.getByTestId("end-hint")).toHaveTextContent(
      "The borrower repays and the loan ends.",
    );
    expect(screen.queryByLabelText("Keep lending until")).toBeNull();

    await userEvent.click(
      within(group).getByRole("radio", { name: "Auto-renew" }),
    );
    expect(screen.getByTestId("end-hint")).toHaveTextContent(
      "Renews each term until either side gives notice.",
    );
    expect(screen.queryByLabelText("Keep lending until")).toBeNull();
  });

  it("UC5: keep lending needs a date at least one term away", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Keep lending" }));
    expect(screen.getByTestId("end-hint")).toHaveTextContent(
      "Repayments go back on offer until the date you pick.",
    );
    expect(await within(readout()).findByRole("status")).toHaveTextContent(
      /Keep lending needs a date after 11 Mar 2027/,
    );
    expect(postButton()).toBeDisabled();
    const date = screen.getByLabelText("Keep lending until");
    await userEvent.type(date, "2027-06-30");
    await waitFor(() => {
      expect(postButton()).toBeEnabled();
    });

    expect(screen.getByTestId("end-hint")).toHaveTextContent(
      "Repayments go back on offer until 30 Jun 2027.",
    );
  });
});

describe("Lend: Advanced (SM-C03)", () => {
  it("a payout address must be a test-network wallet address, never the contract", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    await userEvent.click(screen.getByText("Advanced"));
    const rewards = screen.getByLabelText("Send rewards to");
    await userEvent.type(rewards, "addr1mainnet");
    expect(msg()).toHaveTextContent(
      "Send rewards to: Enter a test-network address (addr_test1…).",
    );
    expect(rewards).toHaveAttribute("aria-invalid", "true");
    expect(postButton()).toBeDisabled();
    // the quote keeps the typed amount while another field blocks posting
    expect(postButton()).toHaveTextContent("Post offer · 500 tUSDC");
    expect(screen.getByTestId("lock")).toHaveTextContent("~2,419 ADA");
    await userEvent.clear(rewards);
    await paste(screen.getByLabelText("Send repayments to"), MOCK_LOAN_ADDRESS);
    expect(msg()).toHaveTextContent(/That is the YieldLoan contract/);
    await userEvent.clear(screen.getByLabelText("Send repayments to"));
    await paste(screen.getByLabelText("Send repayments to"), MOCK_PAYOUT);
    expect(postButton()).toBeEnabled();
  });

  it("Advanced holds only the two payout fields: no stake pool picker (owner decision)", async () => {
    renderApp("/lend");
    await ready();
    await userEvent.click(screen.getByText("Advanced"));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/stake pool/i)).toBeNull();
    expect(screen.getByLabelText("Send rewards to")).toBeInTheDocument();
    expect(screen.getByLabelText("Send repayments to")).toBeInTheDocument();
  });
});

describe("Lend: the form states", () => {
  it("without a wallet the button connects", async () => {
    renderApp("/lend");
    await ready();
    expect(postButton()).toHaveTextContent("Connect wallet");
    await userEvent.click(postButton());
    expect(
      await screen.findByRole("dialog", { name: "Connect a wallet" }),
    ).toBeInTheDocument();
  });

  it("below the minimum, above the balance, not a number", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    const amount = screen.getByLabelText("1 · Amount");
    await userEvent.clear(amount);
    await userEvent.type(amount, "0.5");
    expect(msg()).toHaveTextContent("The smallest offer is 1 tUSDC.");
    await userEvent.clear(amount);
    await userEvent.type(amount, "2500");
    await waitFor(() => {
      expect(msg()).toHaveTextContent(
        "You have 2,000 tUSDC. Lower the amount or get test funds.",
      );
    });
    expect(amount).toHaveAttribute("aria-invalid", "true");
    await userEvent.clear(amount);
    await userEvent.type(amount, "abc");
    expect(msg()).toHaveTextContent("Enter an amount, like 500.");
    await userEvent.click(screen.getByRole("button", { name: "Max 2,000" }));
    expect(amount).toHaveValue("2000");
  });

  it("paused: says so and cannot post (EC-13)", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({
          ...configFixture,
          settings: { ...configFixture.settings, paused: true },
        }),
      ),
    );
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    expect(msg()).toHaveTextContent(
      "New loans are paused. Existing loans are not affected.",
    );
    expect(postButton()).toBeDisabled();
  });

  it("no published price: the lock is set when a borrower takes it", async () => {
    server.use(
      http.get(`${TEST_API}/api/price`, () =>
        HttpResponse.json(
          { error: { code: "price_unavailable", message: "none" } },
          { status: 503 },
        ),
      ),
    );
    renderApp("/lend");
    await screen.findByRole("form", { name: "New offer" });
    expect(await screen.findByText("Set when they borrow")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("lock")).getByRole("button"),
    ).toHaveAccessibleDescription(/^No published price yet/);
  });

  it("devnet: terms are in network days, with the footnote", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({ ...configFixture, dayMs: 60_000 }),
      ),
    );
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    expect(
      screen.getByText("1 day = 1 minute on the devnet."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Keep lending" }));
    const days = screen.getByRole("spinbutton");
    await userEvent.type(days, "200");
    await waitFor(() => {
      expect(postButton()).toBeEnabled();
    });
  });
});

describe("Lend: UC1 post an offer", () => {
  it("builds Create with the chosen terms, the default pool and payouts, and says the offer is live", async () => {
    const got: { terms: NewTerms; expiresAt: number; pool: string }[] = [];
    const builders = {
      ...mockTxBuilders(),
      create: (
        w: WalletInputs,
        a: { terms: NewTerms; expiresAt: number; pool: string },
      ) => {
        got.push(a);
        return mockTxBuilders(MOCK_NEW_POSITION_ID).create(w, a);
      },
    };
    renderApp("/lend", { wallet: richWallet(100, 2000), deps: { builders } });
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "180 days" }));
    await userEvent.click(screen.getByRole("radio", { name: "400%" }));
    await userEvent.click(screen.getByRole("radio", { name: "Auto-renew" }));
    await userEvent.click(screen.getByText("Advanced"));
    await paste(screen.getByLabelText("Send rewards to"), MOCK_PAYOUT);
    await waitFor(() => {
      expect(postButton()).toBeEnabled();
    });
    await userEvent.click(postButton());
    const sheet = await screen.findByRole("dialog", {
      name: "Post offer · 500 tUSDC",
    });
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Post offer · 500 tUSDC" }),
    );
    expect(
      await within(sheet).findByText("Offer live. Waiting for a borrower."),
    ).toBeInTheDocument();
    expect(got[0]).toMatchObject({
      terms: {
        principalAmount: 500_000_000n,
        ratioBps: 40_000,
        termMs: 180 * DAY,
        end: { kind: "renewable" },
        rewardsTo: MOCK_PAYOUT,
        proceedsTo: null,
        minCollateralLovelace: 5_000_000n,
      },
      expiresAt: NOW + 30 * DAY,
    });
    // No picker: the first pool the backend lists, the protocol default.
    expect(got[0]?.pool).toBe(poolsFixture.pools[0]?.id);
    expect(
      within(sheet).getByRole("link", { name: "See offer" }),
    ).toBeInTheDocument();
  });

  it("lists your offers waiting for a borrower", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    const mine = await screen.findByRole("region", { name: "Your offers" });
    await waitFor(() => {
      expect(within(mine).getAllByRole("listitem")).toHaveLength(3);
    });
    expect(mine).toHaveTextContent(
      /1,500 tUSDC\s*90 days\s*300%\s*Waiting for a borrower/,
    );
    expect(mine).toHaveTextContent("Expired");
    expect(mine).toHaveTextContent("Repaid and reposted");
  });
});
