// Portfolio (spec/v1.md 7): one card per token held, both sides, with state,
// next date and rewards so far; offers waiting for a borrower.
import { choose } from "../test/select";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { fixtureId } from "../lib/api/mocks/ids";
import type { PortfolioItem } from "../lib/api/schemas";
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

  it("the totals: lent, borrowed, rewards so far, the next repayment", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const totals = await screen.findByLabelText("Totals");
    expect(totals).toHaveTextContent(/Lent\s*[\d,]+\s*tUSDC/);
    expect(totals).toHaveTextContent(/Borrowed\s*[\d,]+\s*tUSDC/);
    expect(totals).toHaveTextContent(/Rewards so far.*44\.9/);
    expect(totals).toHaveTextContent(/Next repayment.*14 Dec 2026/);
  });

  it("needs you: the borrower's open window and the lender's claim, each with its one action", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const s = await section("Needs you 6");
    expect(cards(s)).toHaveLength(6);
    const repay = within(s).getByRole("article", {
      name: "borrower token, Repay 620 tUSDC",
    });
    expect(repay).toHaveTextContent(/Due 14 Dec 2026/);
    const repayLink = within(repay).getByRole("link", { name: /^Repay/ });
    expect(repayLink).toHaveAttribute(
      "href",
      `/positions/${fixtureId("borrower-window")}`,
    );
    expect(repayLink).toHaveClass("yl-btn--primary");
    const claim = within(s).getByRole("article", {
      name: "lender token, Claim 3,000 ADA",
    });
    const claimLink = within(claim).getByRole("link", {
      name: /^Claim the ADA/,
    });
    expect(claimLink).toHaveClass("yl-btn--ink");
  });

  it("no needs-you strip when nothing needs the holder", async () => {
    const { portfolioOf, wire, MOCK_ADDRESS } =
      await import("../lib/api/mocks/fixtures");
    const calm = (portfolioOf([MOCK_ADDRESS]) as PortfolioItem[]).filter(
      (i) => i.positionId === fixtureId("lender-lent"),
    );
    server.use(
      http.get(`${TEST_API}/api/portfolio`, () =>
        HttpResponse.json(wire({ items: calm as never, syncing: false })),
      ),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(await screen.findByRole("list", { name: "Lending" })).toBeVisible();
    expect(screen.queryByRole("region", { name: /^Needs you/ })).toBeNull();
    // one side only: no Lending / Borrowing switch
    expect(screen.queryByRole("radiogroup", { name: "Side" })).toBeNull();
  });

  it("Lending / Borrowing with counts; one card per token on each side", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const sideGroup = await screen.findByRole("radiogroup", { name: "Side" });
    expect(
      within(sideGroup).getByRole("radio", { name: /Lending\s*10/ }),
    ).toBeChecked();
    expect(cards(screen.getByRole("list", { name: "Lending" }))).toHaveLength(
      10,
    );
    await userEvent.click(
      within(sideGroup).getByRole("radio", { name: /Borrowing\s*8/ }),
    );
    expect(cards(screen.getByRole("list", { name: "Borrowing" }))).toHaveLength(
      8,
    );
  });

  it("status filters with counts: All, Active, Offers, Ended", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const status = await screen.findByRole("group", { name: "Status" });
    const chip = (name: RegExp) => within(status).getByRole("button", { name });
    expect(chip(/^All\s*10$/)).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(chip(/^Offers\s*3$/));
    expect(chip(/^Offers/)).toHaveAttribute("aria-pressed", "true");
    const offers = cards(screen.getByRole("list", { name: "Lending" }));
    expect(offers).toHaveLength(3);
    for (const o of offers)
      expect(o).toHaveTextContent(/tUSDC (on offer|to take back)/);
    await userEvent.click(chip(/^Ended\s*3$/));
    expect(cards(screen.getByRole("list", { name: "Lending" }))).toHaveLength(
      3,
    );
    await userEvent.click(chip(/^Active\s*4$/));
    expect(cards(screen.getByRole("list", { name: "Lending" }))).toHaveLength(
      4,
    );
  });

  it("sort: most urgent first, then largest", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const list = await screen.findByRole("list", { name: "Lending" });
    // most urgent: the claimable loan leads
    expect(cards(list)[0]).toHaveAttribute(
      "data-position-id",
      fixtureId("lender-claimable"),
    );
    await choose("Sort", "Largest");
    const amounts = cards(screen.getByRole("list", { name: "Lending" })).map(
      (c) => c.getAttribute("data-position-id"),
    );
    expect(amounts[0]).toBe(fixtureId("lender-waiting"));
  });

  it("IR-2: every card carries data-position-id, the id its own link opens", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const all = cards(await screen.findByRole("list", { name: "Lending" }));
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

  it("IR-2: a Needs you row does not repeat data-position-id, so one id finds one card", async () => {
    const { container } = renderApp("/portfolio", { wallet: fakeWallet() });
    const needs = await section("Needs you 6");
    for (const row of within(needs).getAllByRole("article")) {
      expect(row).not.toHaveAttribute("data-position-id");
      expect(row.getAttribute("data-needs-id")).toMatch(/\S/);
    }
    const id = fixtureId("lender-claimable");
    expect(
      container.querySelectorAll(`[data-position-id="${id}"]`),
    ).toHaveLength(1);
  });

  it("an ended lender card has no transfer warning, even with a fixed payout", async () => {
    const { portfolioOf, wire, MOCK_ADDRESS } =
      await import("../lib/api/mocks/fixtures");
    const ended = fixtureId("lender-paid-out");
    interface Item {
      position: { id: string; terms: Record<string, unknown> };
    }
    const items = (portfolioOf([MOCK_ADDRESS]) as Item[]).map((i) =>
      i.position.id === ended
        ? {
            ...i,
            position: {
              ...i.position,
              terms: { ...i.position.terms, rewardsTo: MOCK_ADDRESS },
            },
          }
        : i,
    );
    server.use(
      http.get(`${TEST_API}/api/portfolio`, () =>
        HttpResponse.json(wire({ items: items as never, syncing: false })),
      ),
    );
    const { container } = renderApp("/portfolio", { wallet: fakeWallet() });
    await screen.findByRole("list", { name: "Lending" });
    const card = container.querySelector(`[data-position-id="${ended}"]`);
    expect(card).not.toBeNull();
    expect(card).not.toHaveTextContent(
      "A transfer keeps paying the old address.",
    );
  });

  it("a lender card: rewards so far, the ribbon while rewards accrue, the custom payout warning", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const list = await screen.findByRole("list", { name: "Lending" });
    const lent = within(list).getByRole("article", {
      name: "lender token, Active",
    });
    expect(lent).toHaveTextContent(/620\s*tUSDC lent/);
    expect(lent).toHaveTextContent("Rewards so far4.1 ADA");
    expect(lent.querySelector(".yl-ribbon--flow")).not.toBeNull();
    expect(lent).toHaveTextContent("A transfer keeps paying the old address.");
    expect(
      within(lent).getByRole("button", { name: "About custom payouts" }),
    ).toHaveAccessibleDescription(
      /Rewards to addr_test1.*keeps paying the old address until the new holder changes it\./,
    );
    // an offer earns nothing yet: no light loop
    const offer = within(list).getAllByRole("article", {
      name: /lender token, (Offer|Still waiting|Reposted)/,
    })[0];
    expect(offer?.querySelector(".yl-ribbon--flow")).toBeNull();
  });

  it("chips: due soon, notice given, reposted, still waiting, defaulted", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const lending = await screen.findByRole("list", { name: "Lending" });
    expect(
      within(lending).getByRole("article", {
        name: "lender token, Repaid and reposted",
      }),
    ).toBeInTheDocument();
    expect(
      within(lending).getByRole("article", {
        name: "lender token, Still waiting",
      }),
    ).toBeInTheDocument();
    expect(
      within(lending).getByRole("article", { name: "lender token, Defaulted" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Borrowing/ }));
    const borrowing = screen.getByRole("list", { name: "Borrowing" });
    expect(
      within(borrowing).getByRole("article", {
        name: "borrower token, Due soon",
      }),
    ).toBeInTheDocument();
    expect(
      within(borrowing).getByRole("article", {
        name: "borrower token, Notice given",
      }),
    ).toBeInTheDocument();
    const orphan = within(borrowing).getByRole("article", {
      name: "borrower token, Defaulted",
    });
    expect(orphan).toHaveTextContent("Taken by the lender");
  });

  it("a paid-out position says where the money went", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const list = await screen.findByRole("list", { name: "Lending" });
    expect(list).toHaveTextContent("Sent to payout900 tUSDC");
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
    const s = await section("Needs you 6");
    await waitFor(() => {
      expect(within(s).getByText("Pending")).toBeInTheDocument();
    });
  });

  it("syncing: stays quiet (no catching-up line)", async () => {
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
    await screen.findByRole("heading", { level: 1 });
    // Owner, 13 Dec: syncing shows nothing extra; the list just updates.
    expect(screen.queryByText(/Catching up with the chain/)).toBeNull();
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
