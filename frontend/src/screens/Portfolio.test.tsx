// Portfolio (spec/v1.md 7): one card per token held, both sides, with state,
// next date and rewards so far; offers waiting for a borrower.
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { fixtureId } from "../lib/api/mocks/ids";
import { trackedStore } from "../lib/tx/machine";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, NOW, renderApp } from "../test/render";

setupMockServer();

const section = (name: string) => screen.findByRole("region", { name });
const cards = (region: HTMLElement) => within(region).getAllByRole("article");

describe("Portfolio", () => {
  it("without a wallet: asks to connect", async () => {
    renderApp("/portfolio");
    expect(
      await screen.findByText(
        "Connect your wallet to see your loans and offers.",
      ),
    ).toBeInTheDocument();
  });

  it("empty: invites to borrow or lend", async () => {
    server.use(
      http.get(`${TEST_API}/api/portfolio`, () =>
        HttpResponse.json({ items: [], syncing: false }),
      ),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(await screen.findByText("No positions yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse offers" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("link", { name: "Post an offer" })).toHaveAttribute(
      "href",
      "/lend",
    );
  });

  it("the summary line: tokens per side, rewards so far, the next repayment", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const totals = await screen.findByLabelText("Totals");
    expect(totals).toHaveTextContent("Lender tokens10");
    expect(totals).toHaveTextContent("Borrower tokens8");
    expect(totals).toHaveTextContent("Rewards so far44.9 ADA");
    expect(totals).toHaveTextContent("Next repayment");
    expect(totals).toHaveTextContent("14 Dec 2026");
  });

  it("one card per token, in five sections", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(cards(await section("Needs action"))).toHaveLength(6);
    expect(cards(await section("Borrowing"))).toHaveLength(5);
    expect(cards(await section("Lending"))).toHaveLength(3);
    expect(cards(await section("Offers waiting for a borrower"))).toHaveLength(
      2,
    );
    expect(cards(await section("Settled"))).toHaveLength(2);
  });

  it("IR-2: every card carries data-position-id, the id its own link opens", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const all = cards(await section("Borrowing"));
    for (const card of all) {
      const id = card.getAttribute("data-position-id");
      expect(id).toMatch(/\S/);
      const links = within(card)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href"));
      expect(links).toContain(`/positions/${id ?? ""}`);
    }
    // and no two cards of one side share an id
    const ids = all.map((c) => c.getAttribute("data-position-id"));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("needs action: the borrower's open window and the lender's claim", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const s = await section("Needs action");
    const window = within(s).getByRole("article", {
      name: "borrower token, Repayment window open",
    });
    expect(window).toHaveTextContent("Repay 620 tUSDC");
    expect(window).toHaveTextContent("You get back3,000 ADA");
    expect(window).toHaveTextContent(/Due in \d+ d/);
    expect(
      within(window).getByRole("link", { name: /^Open and act/ }),
    ).toHaveAttribute("href", `/positions/${fixtureId("borrower-window")}`);
    const claim = within(s).getByRole("article", {
      name: "lender token, Not repaid",
    });
    expect(claim).toHaveTextContent("Claim 3,000 ADA");
    expect(claim).toHaveTextContent("+3.4 ADA rewards so far");
  });

  it("lender cards show rewards so far and a custom payout warning", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const lent = within(await section("Lending")).getByRole("article", {
      name: "lender token, Lent",
    });
    expect(lent).toHaveTextContent("+4.1 ADA rewards so far");
    expect(lent).toHaveTextContent("Custom payouts stay after a transfer.");
    expect(
      within(lent).getByRole("button", { name: "About custom payouts" }),
    ).toHaveAccessibleDescription(
      /Rewards to addr_test1.*keeps paying the old address until the new holder changes it\./,
    );
  });

  it("notices: due soon, notice given, reposted, offer still waiting", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const borrowing = await section("Borrowing");
    expect(
      within(borrowing).getByRole("article", {
        name: "borrower token, Due soon",
      }),
    ).toBeInTheDocument();
    expect(borrowing).toHaveTextContent("Notice given");
    const waiting = await section("Offers waiting for a borrower");
    expect(waiting).toHaveTextContent("Offer still waiting");
    expect(
      within(waiting).getByRole("article", {
        name: "lender token, Repaid and reposted",
      }),
    ).toHaveTextContent("Reposted for the next borrower");
  });

  it("settled: the orphaned borrower token after a default, and a paid-out position", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const done = await section("Settled");
    expect(
      within(done).getByRole("article", { name: "borrower token, Defaulted" }),
    ).toHaveTextContent("The lender took the ADA");
    expect(done).toHaveTextContent("Paid out");
    expect(done).toHaveTextContent("Sent to payout900 tUSDC");
  });

  it("a pending transaction marks the card (TX-2)", async () => {
    trackedStore.save(sessionStorage, [
      {
        txHash: "e".repeat(64),
        kind: "repay",
        name: fixtureId("borrower-window"),
        title: "Repay",
        doneText: "Repaid.",
        submittedAt: NOW,
        deadline: NOW + 3_600_000,
        status: "confirming",
        dismissed: false,
      },
    ]);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const s = await section("Needs action");
    await waitFor(() => {
      expect(within(s).getByText("Pending")).toBeInTheDocument();
    });
  });

  it("syncing: says a recent change may take a minute", async () => {
    const { portfolioOf, wire, MOCK_ADDRESS } =
      await import("../lib/api/mocks/fixtures");
    server.use(
      http.get(`${TEST_API}/api/portfolio`, () =>
        HttpResponse.json(
          wire({ items: portfolioOf([MOCK_ADDRESS]) as never, syncing: true }),
        ),
      ),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(
      await screen.findByText(/Catching up with the chain\./),
    ).toBeInTheDocument();
  });

  it("error: plain cause and Retry", async () => {
    server.use(
      http.get(`${TEST_API}/api/portfolio`, () =>
        HttpResponse.json(
          { error: { code: "x", message: "Portfolio is down." } },
          { status: 500 },
        ),
      ),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Portfolio is down.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
