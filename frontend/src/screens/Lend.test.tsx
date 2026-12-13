// Lend (spec/v1.md 7; UC1, UC5, UC6; the approved redesign, frames "Lend" and "Lend amount
// error"): the amount field, selectors with a live risk line from the back-test, the
// end-of-term choice, Advanced payouts, and the summary card whose one button says why not.
import { choose } from "../test/select";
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
  priceFixture,
} from "../lib/api/mocks/fixtures";
import type { NewTerms, WalletInputs } from "../lib/tx/builders";
import { mockTxBuilders } from "../lib/tx/builders";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { NOW, renderApp, richWallet } from "../test/render";

setupMockServer();

const DAY = 86_400_000;
const readout = () => screen.getByRole("region", { name: "Your offer" });
const risk = () => screen.getByTestId("risk-line");
/** The summary's one solid button: "Post offer", "Connect wallet", or why it cannot post. */
const postButton = () => within(readout()).getByTestId("post-offer");
const msg = () => within(readout()).getByRole("status");
const amountField = () => screen.getByRole("textbox", { name: "Amount" });
/** Opens Advanced · payouts and sets one payout to a fixed address; returns its input. */
async function fixedPayout(which: "Rewards go to" | "Repayment goes to") {
  const adv = screen.getByText(/^Advanced/);
  if (!adv.closest("details")?.open) await userEvent.click(adv);
  await choose(which, "A fixed address");
  return screen.getByRole("textbox", {
    name: which === "Rewards go to" ? "Send rewards to" : "Send repayments to",
  });
}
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
  it("UC1: calculator terms prefill an editable form without connecting or posting", async () => {
    renderApp("/lend?amount=815&ratio=250&days=180");
    await ready();
    expect(amountField()).toHaveValue("815");
    expect(screen.getByRole("radio", { name: "250%" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "180 days" })).toBeChecked();
    expect(postButton()).toHaveTextContent(/^Connect wallet$/);
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "90 days" }));
    expect(readout()).toHaveTextContent("Term90 days");
  });

  it.each(["99", "1000001", "5e2", "100.25"])(
    "UC1: rejects invalid amount %s and unsupported calculator presets",
    async (amount) => {
      renderApp(`/lend?amount=${amount}&ratio=101&days=1`);
      await ready();
      expect(amountField()).toHaveValue("500");
      expect(screen.getByRole("radio", { name: "300%" })).toBeChecked();
      expect(screen.getByRole("radio", { name: "90 days" })).toBeChecked();
    },
  );

  it("estimates the yield as staking rate × ratio, and quotes the lock at the published price", async () => {
    renderApp("/lend");
    await ready();
    expect(screen.getByTestId("yield")).toHaveTextContent(/^~6\.3%\/yr/);
    expect(
      within(readout()).getByRole("button", { name: "About the yield" }),
    ).toHaveAccessibleDescription(
      "In ADA, only while lent. An estimate from today’s staking rate, never guaranteed.",
    );
    expect(screen.getByTestId("lock")).toHaveTextContent("~2,419 ADA");
    expect(
      within(screen.getByTestId("lock")).getByRole("button"),
    ).toHaveAccessibleDescription(
      "At 1 ADA = 0.62 tUSDC, set when they borrow.",
    );
    const share = screen.getByTestId("share");
    expect(within(share).getByRole("definition")).toHaveTextContent(
      /^90% of rewards$/,
    );
    expect(
      within(share).getByRole("button", { name: "About Your share" }),
    ).toHaveAccessibleDescription(
      "10% of rewards goes to the protocol. Borrowers pay nothing.",
    );
    expect(readout()).toHaveTextContent("Term90 days");
    expect(postButton()).toHaveTextContent(/^Connect wallet$/);
  });

  it("the heading says what the lender gets, with the protocol's share from the config", async () => {
    renderApp("/lend");
    await ready();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Lend tUSDC, earn ADA rewards",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The borrower’s locked ADA keeps staking. You get 90% of its rewards.",
      ),
    ).toBeInTheDocument();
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
    // The one helper line in the summary says the same, without the (i).
    expect(readout()).toHaveTextContent(
      "Covered unless ADA falls more than 66.7% in the term.",
    );
    await userEvent.click(screen.getByRole("radio", { name: "250%" }));
    await userEvent.click(screen.getByRole("radio", { name: "180 days" }));
    expect(within(risk()).getByRole("definition")).toHaveTextContent(
      /^Aggressive$/,
    );
    expect(tip()).toHaveAccessibleDescription(
      /^Covered unless ADA falls more than 60% in the term/,
    );
    // The figures ease to their new values (220ms), then hold them.
    await waitFor(() => {
      expect(screen.getByTestId("yield")).toHaveTextContent(/^~5\.3%\/yr$/);
    });
    await waitFor(() => {
      expect(screen.getByTestId("lock")).toHaveTextContent("~2,016 ADA");
    });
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
    expect(readout()).not.toHaveTextContent(/Covered unless/);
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
    // No date yet: the button asks for one, and nothing is wrong yet.
    const form = screen.getByRole("form", { name: "New offer" });
    expect(postButton()).toBeDisabled();
    expect(postButton()).toHaveTextContent(/^Pick a date$/);
    expect(within(form).queryByRole("status")).toBeNull();
    // Too early: the reason sits under the date; the button says it short.
    const date = screen.getByLabelText("Keep lending until");
    await userEvent.type(date, "2027-01-15");
    expect(await within(form).findByRole("status")).toHaveTextContent(
      /Keep lending needs a date after 11 Mar 2027/,
    );
    expect(date).toHaveAttribute("aria-invalid", "true");
    expect(postButton()).toHaveTextContent(/^Pick a later date$/);
    await userEvent.clear(date);
    await userEvent.type(date, "2027-06-30");
    await waitFor(() => {
      expect(postButton()).toBeEnabled();
    });
    expect(postButton()).toHaveTextContent(/^Post offer$/);
    expect(within(form).queryByRole("status")).toBeNull();

    expect(screen.getByTestId("end-hint")).toHaveTextContent(
      "Repayments go back on offer until 30 Jun 2027.",
    );
  });
});

describe("Lend: Advanced (SM-C03)", () => {
  it("a payout address must be a test-network wallet address, never the contract", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    const rewards = await fixedPayout("Rewards go to");
    await userEvent.type(rewards, "addr1mainnet");
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^Enter a test-network address \(addr_test1…\)\.$/,
    );
    expect(rewards).toHaveAttribute("aria-invalid", "true");
    expect(rewards).toHaveAccessibleDescription(
      "Enter a test-network address (addr_test1…).",
    );
    expect(postButton()).toBeDisabled();
    expect(postButton()).toHaveTextContent(/^Check the payout address$/);
    // the quote keeps the typed amount while another field blocks posting
    expect(screen.getByTestId("lock")).toHaveTextContent("~2,419 ADA");
    await userEvent.clear(rewards);
    const repay = await fixedPayout("Repayment goes to");
    await paste(repay, MOCK_LOAN_ADDRESS);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /That is the YieldLoan contract/,
    );
    await userEvent.clear(repay);
    await paste(repay, MOCK_PAYOUT);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(postButton()).toBeEnabled();
  });

  it("back to the token holder: a typed address no longer counts", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await ready();
    const rewards = await fixedPayout("Rewards go to");
    await userEvent.type(rewards, "addr1mainnet");
    expect(postButton()).toBeDisabled();
    await choose("Rewards go to", "Whoever holds the lender token");
    expect(
      screen.queryByRole("textbox", { name: "Send rewards to" }),
    ).toBeNull();
    expect(postButton()).toBeEnabled();
  });

  it("Advanced holds only the two payout fields: no stake pool picker (owner decision)", async () => {
    renderApp("/lend");
    await ready();
    await userEvent.click(screen.getByText("Advanced · payouts"));
    const choices = screen.getAllByRole("combobox");
    expect(choices.map((c) => c.getAttribute("id"))).toEqual([
      "rewards-to-mode",
      "proceeds-to-mode",
    ]);
    for (const c of choices) {
      await userEvent.click(c);
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "Whoever holds the lender token",
        "A fixed address",
      ]);
      await userEvent.keyboard("{Escape}");
    }
    expect(screen.queryByText(/stake pool/i)).toBeNull();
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
    const amount = amountField();
    await waitFor(() => {
      expect(
        screen.getByText("Wallet 2,000 tUSDC · min 1"),
      ).toBeInTheDocument();
    });
    await userEvent.clear(amount);
    await userEvent.type(amount, "0.5");
    expect(screen.getByRole("alert")).toHaveTextContent(/^Minimum is 1 tUSDC$/);
    expect(postButton()).toHaveTextContent(/^Enter at least 1 tUSDC$/);
    expect(postButton()).toBeDisabled();
    await userEvent.clear(amount);
    await userEvent.type(amount, "2500");
    // The design's error state: one line under the field, the button says why.
    expect(amount).toHaveValue("2,500");
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^More than your wallet \(2,000 tUSDC\)$/,
    );
    expect(amount).toHaveAttribute("aria-invalid", "true");
    expect(postButton()).toHaveTextContent(/^Not enough tUSDC$/);
    expect(postButton()).toBeDisabled();
    await userEvent.clear(amount);
    await userEvent.type(amount, "abc");
    expect(amount).toHaveValue("");
    expect(screen.getByRole("alert")).toHaveTextContent(/^Enter an amount$/);
    expect(postButton()).toHaveTextContent(/^Enter an amount$/);
    // Regression: an empty amount shows no lock (it read "~5 ADA", the floor).
    expect(screen.getByTestId("lock")).toHaveTextContent(/—/);
    await userEvent.click(
      screen.getByRole("button", { name: /^Max, 2,000(\.0+)? tUSDC$/ }),
    );
    expect(amount).toHaveValue("2,000");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(postButton()).toHaveTextContent(/^Post offer$/);
    expect(postButton()).toBeEnabled();
  });

  it("the amount keeps separators and at most 6 decimals", async () => {
    renderApp("/lend", { wallet: richWallet(100, 5_000_000) });
    await ready();
    const amount = amountField();
    await userEvent.clear(amount);
    await userEvent.type(amount, "1234567.1234567");
    expect(amount).toHaveValue("1,234,567.123456");
    await waitFor(() => {
      expect(screen.getByTestId("lock")).toHaveTextContent(
        /^Borrower locks.*~5,9\d\d,\d{3} ADA$/,
      );
    });
  });

  it("without a wallet: the minimum as the hint, no Max chip", async () => {
    renderApp("/lend");
    await ready();
    expect(screen.getByText("Min 1 tUSDC")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Max/ })).toBeNull();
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
    expect(postButton()).toHaveTextContent(/^New loans are paused$/);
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

  it("no published price (null, the backend's normal answer): no error, the lock is set later", async () => {
    server.use(
      http.get(`${TEST_API}/api/price`, () => HttpResponse.json(null)),
    );
    renderApp("/lend");
    await screen.findByRole("form", { name: "New offer" });
    expect(await screen.findByText("Set when they borrow")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a stale price: no global banner (owner, 13 Dec); only Borrow says it, in its own line", async () => {
    server.use(
      http.get(`${TEST_API}/api/price`, () =>
        HttpResponse.json({ ...priceFixture, fresh: false }),
      ),
    );
    renderApp("/lend");
    await screen.findByRole("form", { name: "New offer" });
    expect(screen.queryByText(/The price is being updated/)).toBeNull();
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
    await paste(await fixedPayout("Rewards go to"), MOCK_PAYOUT);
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
      /1,500 tUSDC\s*90 days · 300%\s*Waiting for a borrower/,
    );
    expect(mine).toHaveTextContent("Expired");
    expect(mine).toHaveTextContent("Repaid and reposted");
  });
});
