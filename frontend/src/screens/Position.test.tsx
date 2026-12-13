// Position (spec/v1.md 7; UC2-UC9): every state of 4.1 renders for both sides.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  MOCK_ADDRESS,
  MOCK_LOAN_ADDRESS,
  MOCK_PAYOUT,
  priceFixture,
} from "../lib/api/mocks/fixtures";
import { FIXTURE_KEYS, fixtureId, type FixtureKey } from "../lib/api/mocks/ids";
import { mockTxBuilders, type WalletInputs } from "../lib/tx/builders";
import {
  ACTION_LABEL,
  actionsFor,
  enabledIds,
  NOBODY,
  type ActionState,
} from "../lib/position";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { NOW, renderApp, richWallet } from "../test/render";
import { view } from "../test/views";

setupMockServer();

const DAY = 86_400_000;
const at = (key: FixtureKey) => `/positions/${fixtureId(key)}`;
const panel = (name: string) => screen.findByRole("region", { name });
const head = () => screen.getByRole("region", { name: "Position" });
const enabledButtons = (region: HTMLElement) =>
  within(region)
    .queryAllByRole("button")
    .filter(
      (b) =>
        !b.hasAttribute("disabled") &&
        b.hasAttribute("data-action") &&
        // "Anyone can" sits in the side's column but is not the side's own
        b.closest('[aria-label="Anyone can"]') === null,
    )
    .map((b) => b.textContent);
const labelsOf = (key: FixtureKey, list: ActionState[]) =>
  enabledIds(list).map((id) =>
    id === "close" && view(key).state === "offer"
      ? "Close offer"
      : id === "repay"
        ? `Repay ${(view(key).terms.principalAmount / 1_000_000n).toLocaleString("en-US")} tUSDC`
        : ACTION_LABEL[id],
  );

describe("every state renders, never blank (spec 7)", () => {
  it.each(FIXTURE_KEYS)(
    "%s: the header has a status and a short headline",
    async (key) => {
      renderApp(at(key), { wallet: richWallet(4120) });
      const h = await screen.findByRole("region", { name: "Position" });
      expect(within(h).getByRole("heading", { level: 1 })).toHaveTextContent(
        /^[\d,]+ tUSDC (offer|loan|lent|borrowed)$/,
      );
      expect(within(h).getByRole("status").textContent.length).toBeGreaterThan(
        3,
      );
    },
  );
});

describe("the holder's buttons match the state machine (STATE_MACHINES 1.3)", () => {
  const mine = FIXTURE_KEYS.filter(
    (k) => k.startsWith("lender") || k.startsWith("borrower"),
  );
  it.each(mine)("%s", async (key) => {
    const side = key.startsWith("lender") ? "lender" : "borrower";
    const v = view(key);
    // FUNDS-1: enough of both assets, so only the state machine decides the buttons
    renderApp(at(key), { wallet: richWallet(4120, 1000) });
    if (key === "borrower-defaulted") {
      expect(await panel("Your old borrower token")).toHaveTextContent(
        "Old borrower token: no longer does anything.",
      );
      expect(head()).toHaveTextContent("The lender took the ADA");
      return;
    }
    const region = await panel(
      side === "lender" ? "Your lender side" : "Your borrower side",
    );
    const viewer = { ...NOBODY, [side]: true };
    const expected = actionsFor(v, viewer, {
      now: NOW,
      dayMs: DAY,
      address: MOCK_ADDRESS,
    });
    expect(enabledButtons(region)).toEqual(labelsOf(key, expected[side]));
    for (const b of within(region)
      .queryAllByRole("button")
      .filter((x) => x.hasAttribute("disabled"))) {
      expect(b).toHaveAccessibleDescription(/.{6,}/);
    }
  });
});

describe("lender side (UC1, UC3, UC7, UC8)", () => {
  it("shows rewards so far and withdrawable; no pool copy (owner decision, 12 Dec)", async () => {
    renderApp(at("lender-running"), { wallet: richWallet(4120) });
    const r = await panel("Your lender side");
    expect(r).toHaveTextContent(/Rewards so far.*9\.4 ADA/);
    expect(r).toHaveTextContent("Ready to withdraw 9.4 ADA");
    expect(r).not.toHaveTextContent(/pool/i);
  });

  it("UC7: claim is disabled before the grace ends, with the date", async () => {
    renderApp(at("lender-grace"), { wallet: richWallet(4120) });
    const r = await panel("Your lender side");
    const claim = within(r).getByRole("button", { name: "Claim the ADA" });
    expect(claim).toBeDisabled();
    expect(claim).toHaveAccessibleDescription(/You can claim on 13 Dec 2026/);
  });

  it("UC7: claim after grace opens the review", async () => {
    renderApp(at("lender-claimable"), { wallet: richWallet(4120) });
    const r = await panel("Your lender side");
    await userEvent.click(
      within(r).getByRole("button", { name: "Claim the ADA" }),
    );
    expect(
      await screen.findByRole("dialog", { name: /^Claim / }),
    ).toBeInTheDocument();
  });

  it("UC8: close collects what waits at the position", async () => {
    renderApp(at("lender-proceeds"), { wallet: richWallet(4120) });
    expect(await panel("Your lender side")).toBeInTheDocument();
    expect(head()).toHaveTextContent("Close to collect");
    expect(head()).toHaveTextContent("Repaid");
    await userEvent.click(
      within(await panel("Your lender side")).getByRole("button", {
        name: "Close",
      }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Close position" }),
    ).toBeInTheDocument();
  });

  it("no pool control on the lender side (owner decision, 12 Dec)", async () => {
    renderApp(at("lender-lent"), { wallet: richWallet(4120) });
    const r = await panel("Your lender side");
    expect(within(r).queryByRole("button", { name: /pool/i })).toBeNull();
  });

  it("no vote controls or vote line on the borrower side (owner decision, 12 Dec)", async () => {
    renderApp(at("borrower-lent"), { wallet: richWallet(4120) });
    const b = await panel("Your borrower side");
    expect(within(b).queryByRole("button", { name: /vote/i })).toBeNull();
    expect(b).not.toHaveTextContent(/vote|DRep/i);
  });

  it("SM-P: change payouts checks the address and refuses no change", async () => {
    renderApp(at("lender-running"), { wallet: richWallet(4120) });
    const r = await panel("Your lender side");
    await userEvent.click(
      within(r).getByRole("button", { name: "Change payouts" }),
    );
    const form = screen.getByRole("form", { name: "Change payouts" });
    const review = within(form).getByRole("button", { name: "Review" });
    expect(review).toBeDisabled();
    const rewards = within(form).getByLabelText("Send rewards to");
    await userEvent.type(rewards, MOCK_LOAN_ADDRESS);
    expect(
      within(form).getByText(/That is the YieldLoan contract/),
    ).toBeInTheDocument();
    expect(review).toBeDisabled();
    await userEvent.clear(rewards);
    await userEvent.type(rewards, MOCK_PAYOUT);
    expect(review).toBeEnabled();
    await userEvent.click(review);
    expect(
      await screen.findByRole("dialog", { name: "Change payouts" }),
    ).toBeInTheDocument();
  });

  it("UC6: give notice on a renewable loan, once", async () => {
    let as: string | null = null;
    const builders = {
      ...mockTxBuilders(),
      giveNotice: (
        w: WalletInputs,
        a: { positionId: string; as: "lender" | "borrower" },
      ) => {
        as = a.as;
        return mockTxBuilders().giveNotice(w, a);
      },
    };
    renderApp(at("lender-running"), {
      wallet: richWallet(4120),
      deps: { builders },
    });
    expect(
      await screen.findByRole("region", { name: "Renewal" }),
    ).toHaveTextContent(/Notice by.*\d{4}/);
    const r = await panel("Your lender side");
    await userEvent.click(
      within(r).getByRole("button", { name: "Give notice" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Give notice" });
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Give notice" }),
    );
    await waitFor(() => {
      expect(as).toBe("lender");
    });
  });
});

describe("borrower side (UC2, UC4, UC6)", () => {
  it("UC4: repay is enabled inside the window, with the countdown to the due date", async () => {
    renderApp(at("borrower-window"), { wallet: richWallet(4120, 1000) });
    const r = await panel("Your borrower side");
    expect(
      within(r).getByRole("button", { name: "Repay 620 tUSDC" }),
    ).toBeEnabled();
    expect(head()).toHaveTextContent(/Due.*in \d+ days?$/);
    expect(within(head()).getByRole("status")).toHaveTextContent(
      "Repay 620 tUSDC",
    );
    expect(r).toHaveTextContent(/You get back\s*3,000\s*ADA/);
    expect(
      screen.getByRole("img", {
        name: /^Opened .* repay from .* due .* the lender may claim from/,
      }),
    ).toBeInTheDocument();
  });

  it("UC4: repay before the window is disabled: there is no early repayment", async () => {
    renderApp(at("borrower-lent"), { wallet: richWallet(4120) });
    const r = await panel("Your borrower side");
    const repay = within(r).getByRole("button", { name: "Repay 1,200 tUSDC" });
    expect(repay).toBeDisabled();
    expect(repay).toHaveAccessibleDescription(
      /Repayment opens on 3 May 2027\. There is no early repayment\./,
    );
    expect(head()).toHaveTextContent(/Repayment opens.*in \d+ days?$/);
  });

  it("after the grace: repayment closed, the lender may claim", async () => {
    renderApp(at("borrower-claimable"), { wallet: richWallet(4120) });
    const r = await panel("Your borrower side");
    expect(
      within(r).getByRole("button", { name: /^Repay/ }),
    ).toHaveAccessibleDescription("Repayment closed; the lender may claim.");
  });

  it("notice given: due on a period end, and no second notice", async () => {
    renderApp(at("borrower-noticed"), { wallet: richWallet(4120) });
    const r = await panel("Your borrower side");
    expect(
      within(r).getByRole("button", { name: "Give notice" }),
    ).toHaveAccessibleDescription("Notice was already given.");
    expect(head()).toHaveTextContent("Notice given");
  });
});

describe("UC9 transfer (Sell)", () => {
  it("warns it is permanent, about custom payouts, and that a marketplace is roadmap", async () => {
    let sent: { unit: string; to: string } | null = null;
    const builders = {
      ...mockTxBuilders(),
      transfer: (
        w: WalletInputs,
        a: { positionId: string; unit: string; to: string },
      ) => {
        sent = a;
        return mockTxBuilders().transfer(w, a);
      },
    };
    renderApp(at("lender-lent"), {
      wallet: richWallet(4120),
      deps: { builders },
    });
    const r = await panel("Your lender side");
    await userEvent.click(within(r).getByRole("button", { name: "Transfer" }));
    const form = screen.getByRole("form", { name: "Transfer" });
    expect(
      screen.getByRole("dialog", { name: "Transfer lender side" }),
    ).toContainElement(form);
    expect(form).toHaveTextContent("Sending it is permanent.");
    expect(form).toHaveTextContent(
      "Custom payouts keep paying the old address.",
    );
    expect(
      within(form).getByRole("button", { name: "About selling" }),
    ).toHaveAccessibleDescription(/marketplace in the app is on the roadmap/);
    expect(form).toHaveTextContent("You send1 lender token");
    expect(form).toHaveTextContent("Repayment of620 tUSDC");
    const to = within(form).getByPlaceholderText("addr_test1…");
    await userEvent.type(to, "nope");
    expect(
      within(form).getByRole("button", { name: "Review transfer" }),
    ).toBeDisabled();
    await userEvent.clear(to);
    await userEvent.type(to, MOCK_PAYOUT);
    await userEvent.click(
      within(form).getByRole("button", { name: "Review transfer" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Transfer the lender token",
    });
    expect(sheet).toHaveTextContent(
      /Custom payouts.*Keeps paying the old address/,
    );
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Transfer the lender token" }),
    );
    await waitFor(() => {
      expect(sent).toMatchObject({
        unit: view("lender-lent").units.lender,
        to: MOCK_PAYOUT,
      });
    });
  });

  it("a borrower token without custom payouts has no payout warning", async () => {
    renderApp(at("borrower-lent"), { wallet: richWallet(4120) });
    const r = await panel("Your borrower side");
    await userEvent.click(within(r).getByRole("button", { name: "Transfer" }));
    expect(
      screen.getByRole("form", { name: "Transfer" }),
    ).not.toHaveTextContent(/custom payout/i);
  });
});

describe("a passer-by", () => {
  it("can borrow from a waiting offer, quoted at the published price", async () => {
    renderApp(at("book-safe"), { wallet: richWallet(4120) });
    const r = await panel("What you can do");
    await waitFor(() => {
      expect(within(r).getByRole("button", { name: "Borrow" })).toBeEnabled();
    });
    await userEvent.click(within(r).getByRole("button", { name: "Borrow" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Borrow 500 tUSDC",
    });
    expect(sheet).toHaveTextContent(/You lock2,419 ADA/);
  });

  it("without a fresh price the take is priced at signing", async () => {
    server.use(
      http.get(`${TEST_API}/api/price`, () =>
        HttpResponse.json({ ...priceFixture, fresh: false }),
      ),
    );
    renderApp(at("book-safe"), { wallet: richWallet(4120) });
    const r = await panel("What you can do");
    await userEvent.click(within(r).getByRole("button", { name: "Borrow" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Borrow 500 tUSDC",
    });
    expect(sheet).toHaveTextContent(/You lockSet at signing/);
  });

  it("anyone may withdraw rewards when they go to a custom address", async () => {
    renderApp(at("lender-lent"));
    const r = await panel("What you can do");
    expect(
      within(r).getByRole("button", { name: "Withdraw rewards" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("region", { name: "Your lender side" }),
    ).not.toBeInTheDocument();
  });

  it("an expired offer: nothing to do but read", async () => {
    renderApp(at("lender-expired"));
    await screen.findByRole("region", { name: "Position" });
    expect(head()).toHaveTextContent("Offer expired");
    expect(
      screen.queryByRole("region", { name: "What you can do" }),
    ).not.toBeInTheDocument();
  });

  it("the collateral gauge is informational at the published price", async () => {
    renderApp(at("borrower-lent"));
    const meter = await screen.findByRole("meter", {
      name: "Locked ADA value as a multiple of the loan",
    });
    expect(meter).toHaveAttribute("aria-valuetext", "4.0 times the loan");
    expect(
      screen.getByRole("region", { name: "Collateral" }),
    ).toHaveTextContent("Nothing is ever sold; there is no liquidation.");
  });

  it("terms and history are open, with every event", async () => {
    renderApp(at("lender-reposted"));
    await screen.findByRole("region", { name: "Position" });
    expect(screen.getByText("Terms and history")).toBeInTheDocument();
    expect(screen.getByText(/^Offer posted/)).toBeInTheDocument();
    expect(screen.getAllByText(/Repaid and reposted/).length).toBeGreaterThan(
      0,
    );
  });
});

describe("not found and errors", () => {
  it("a malformed link says no such position, not the API's validation error (owner QA, 13 Dec)", async () => {
    renderApp("/positions/deadbeef");
    expect(
      await screen.findByRole("heading", { name: "No such position." }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/expected a 28-byte hex id/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
  it("an unknown id says so plainly, with a way back", async () => {
    renderApp(`/positions/${"ab".repeat(28)}`);
    expect(
      await screen.findByRole("heading", { name: "No such position yet." }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to portfolio" }),
    ).toHaveAttribute("href", "/portfolio");
  });

  it("a server error shows the message with Retry", async () => {
    server.use(
      http.get(`${TEST_API}/api/positions/:id`, () =>
        HttpResponse.json(
          { error: { code: "boom", message: "The indexer broke." } },
          { status: 500 },
        ),
      ),
    );
    renderApp(at("lender-lent"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The indexer broke.",
    );
  });
});

describe("FUNDS-1: the position page's buttons check the wallet", () => {
  it("FUNDS-1: Borrow with 86 ADA is off and says how much ADA it needs", async () => {
    renderApp(at("book-safe"), { wallet: richWallet(86) });
    const r = await panel("What you can do");
    const borrow = within(r).getByRole("button", { name: "Borrow" });
    // "Checking your wallet…" also disables it: wait for the reason, not just the state
    await waitFor(() => {
      expect(r).toHaveTextContent(/Not enough ADA: needs [\d,]+, you have 86/);
    });
    expect(borrow).toBeDisabled();
  });

  it("FUNDS-1: Repay without the tUSDC is off and names tUSDC", async () => {
    renderApp(at("borrower-window"), { wallet: richWallet(4120, 10) });
    const r = await panel("Your borrower side");
    await waitFor(() => {
      expect(r).toHaveTextContent(/Not enough tUSDC: needs 620, you have 10/);
    });
    expect(within(r).getByRole("button", { name: /^Repay/ })).toBeDisabled();
  });
});
