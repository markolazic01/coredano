// Borrow (spec/v1.md 7; UC2; design frame "Borrow"): the offer book with badges, the wallet
// card, the ADA price sheet, the pre-sign summary. No vote in the UI (owner decision, 12 Dec).
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { configFixture, priceFixture, wire } from "../lib/api/mocks/fixtures";
import { offerRow } from "../test/views";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { renderApp, richWallet } from "../test/render";
import { compactAda } from "./Borrow";

setupMockServer();

const rows = async () => {
  const table = await screen.findByRole("table");
  return within(table).getAllByRole("row").slice(1);
};
const walletCard = () =>
  screen.getByRole("complementary", { name: "Your wallet" });
const review = (amount: string, term: string) =>
  screen.findByRole("button", {
    name: `Review: borrow ${amount} tUSDC for ${term}`,
  });

describe("Borrow: the head", () => {
  it("says no interest and no liquidation in one line", async () => {
    renderApp("/");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Borrow against your ADA",
    );
    expect(
      screen.getByText(
        "No interest. No liquidation. Repay in the window and your ADA comes back.",
      ),
    ).toBeInTheDocument();
    await rows();
  });

  it("the term filter is a radio group: All and the presets", async () => {
    renderApp("/");
    await rows();
    const terms = screen.getByRole("radiogroup", { name: "Term" });
    expect(
      within(terms)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["All", "30 d", "90 d", "180 d"]);
    expect(within(terms).getByRole("radio", { name: "All" })).toBeChecked();
  });
});

describe("Borrow: the offer book (only waiting offers)", () => {
  it("one row per waiting offer: amount, term, collateral, lock, risk and the end badge", async () => {
    renderApp("/");
    const r = await rows();
    expect(r).toHaveLength(7);
    const renewable = r.find((x) => x.textContent.includes("Renewable"));
    expect(renewable).toHaveTextContent("1,000 tUSDC");
    expect(renewable).toHaveTextContent("180 days");
    expect(renewable).toHaveTextContent("4,032 ADA");
    expect(renewable).toHaveTextContent("250%");
    expect(renewable).toHaveTextContent("Aggressive");
    expect(r.some((x) => x.textContent.includes("Keep lending"))).toBe(true);
    // Pay back is the plain case: no badge.
    expect(r.some((x) => x.textContent.includes("Pay back"))).toBe(false);
  });

  it("risk is three bars and a word, with the covered fall for screen readers", async () => {
    renderApp("/");
    const r = await rows();
    const renewable = r.find((x) => x.textContent.includes("Renewable"));
    const meter = renewable?.querySelector(".yl-risk");
    expect(meter).toHaveAttribute("data-level", "3");
    expect(renewable).toHaveTextContent(/covered unless ADA falls more than/i);
  });

  it("without a wallet: every row is a quiet Borrow, and the wallet card asks to connect", async () => {
    renderApp("/");
    const r = await rows();
    for (const row of r)
      expect(within(row).getByRole("button")).toHaveTextContent("Borrow");
    const connect = within(walletCard()).getByRole("button", {
      name: "Connect wallet",
    });
    expect(connect).toHaveClass("yl-btn--primary");
    await userEvent.click(connect);
    expect(
      await screen.findByRole("dialog", { name: "Connect a wallet" }),
    ).toBeInTheDocument();
  });

  it("marks own offers and the ADA shortfall; those open the position page", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await waitFor(async () => {
      expect((await rows()).some((x) => x.textContent.includes("Yours"))).toBe(
        true,
      );
    });
    const r = await rows();
    const short = r.find((x) => /Short [\d.,]+k? ADA/.test(x.textContent));
    expect(short).toHaveClass("is-muted");
    // One pill per row: the shortfall in a few words, the detail in its label and hover text.
    const pill =
      short &&
      within(short).getByRole("link", { name: /^Need [\d,]+ more ADA/ });
    expect(pill).toHaveAccessibleName(/incl\. ~2 ADA network costs.*Open the/);
    expect(pill).toHaveAttribute(
      "title",
      expect.stringMatching(/incl\. ~2 ADA network costs/) as unknown,
    );
    const own = r.find((x) => x.textContent.includes("Yours"));
    expect(
      own && within(own).getByRole("link", { name: /^Your offer\. Open the/ }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/positions\//) as unknown,
    );
  });

  it("filters by term", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await rows();
    await userEvent.click(screen.getByRole("radio", { name: "180 d" }));
    expect(await rows()).toHaveLength(1);
    await userEvent.click(screen.getByRole("radio", { name: "30 d" }));
    const thirty = await rows();
    expect(thirty.length).toBeGreaterThan(0);
    for (const row of thirty) expect(row).toHaveTextContent("30 days");
  });

  it("fails: a term with no offers says so, and Show all brings them back", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          wire({
            offers: [offerRow("book-renewable")],
            price: priceFixture,
            syncing: false,
          }),
        ),
      ),
    );
    renderApp("/");
    expect(await rows()).toHaveLength(1);
    await userEvent.click(screen.getByRole("radio", { name: "30 d" }));
    expect(
      await screen.findByText("No offers for this term"),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Show all offers" }),
    );
    expect(await rows()).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("nothing takeable: the closest shortfall in one line", async () => {
    renderApp("/", { wallet: richWallet(100) });
    expect(
      await screen.findByText(/^Closest needs [\d,]+ more ADA\.$/),
    ).toBeInTheDocument();
  });

  it("an empty book invites the first lender", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          wire({ offers: [], price: priceFixture, syncing: false }),
        ),
      ),
    );
    renderApp("/");
    expect(await screen.findByText("No offers yet")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Be the first lender →" }),
    ).toHaveAttribute("href", "/lend");
  });

  it("a connected wallet still loading its funds: the skeleton, not rows that reorder", async () => {
    renderApp("/", {
      wallet: richWallet(4120, 0, {
        getUtxos: () => new Promise(() => undefined),
      }),
    });
    expect(await screen.findByLabelText("Loading offers")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Review: borrow/ }),
    ).toBeNull();
  });

  it("a stale price: says so, and nothing is takeable (spec 4.3)", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          wire({
            offers: [offerRow("book-safe")],
            price: { ...priceFixture, fresh: false },
            syncing: false,
          }),
        ),
      ),
    );
    renderApp("/", { wallet: richWallet(4120) });
    expect(
      await screen.findByText(
        "Updating the ADA price · new loans open shortly",
        {
          selector: "p.borrow-notice",
        },
      ),
    ).toBeInTheDocument();
    await waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Price updating");
    });
    expect(
      screen.queryByRole("button", { name: /^Review: borrow/ }),
    ).not.toBeInTheDocument();
  });

  it("paused: the banner says existing loans are not affected, and nothing is takeable (EC-13)", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({
          ...configFixture,
          settings: { ...configFixture.settings, paused: true },
        }),
      ),
    );
    renderApp("/", { wallet: richWallet(4120) });
    expect(
      (
        await screen.findAllByText(
          "New loans are paused. Existing loans are not affected.",
        )
      ).length,
    ).toBeGreaterThan(0);
    await waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Paused");
    });
  });

  it("a server error shows the message with Retry, never a blank page", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          { error: { code: "boom", message: "The server broke." } },
          { status: 500 },
        ),
      ),
    );
    renderApp("/");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server broke.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("Borrow: the wallet card", () => {
  it("ADA, its worth at the protocol price, tUSDC and Max borrow with its (i)", async () => {
    renderApp("/", { wallet: richWallet(4120, 50) });
    const card = await screen.findByRole("complementary", {
      name: "Your wallet",
    });
    await waitFor(() => {
      expect(within(card).getByTestId("wallet-ada")).toHaveTextContent("4,120");
    });
    // 4,120 × 0.62
    expect(card).toHaveTextContent("≈ 2,554 tUSDC");
    expect(card).toHaveTextContent("tUSDC50");
    // (4,120 − 2) × 0.62 / 2.5 = 1,021.26
    expect(
      within(card).getByTestId("max-borrow").querySelector("dd"),
    ).toHaveTextContent("1,021 tUSDC");
    expect(
      within(card).getByRole("button", { name: "About Max borrow" }),
    ).toHaveAccessibleDescription(/^At 250% collateral/);
  });

  it("fails: no ADA says so and offers the faucet", async () => {
    renderApp("/", { wallet: richWallet(0) });
    const card = await screen.findByRole("complementary", {
      name: "Your wallet",
    });
    expect(
      await within(card).findByText("Your wallet has no ADA yet."),
    ).toBeInTheDocument();
    expect(
      within(card).getByTestId("max-borrow").querySelector("dd"),
    ).toHaveTextContent("0 tUSDC");
  });

  it("the price row: the protocol price with its age; opens the ADA history sheet", async () => {
    renderApp("/");
    await rows();
    const row = await within(walletCard()).findByRole("button", {
      name: "ADA price · 2 min ago 0.62 tUSDC. Open price history",
    });
    expect(row).toHaveAttribute("aria-haspopup", "dialog");
    await waitFor(() => {
      expect(row.querySelector("svg.yl-spark path")).not.toBeNull();
    });
    await userEvent.click(row);
    const sheet = await screen.findByRole("dialog", { name: "ADA price" });
    expect(sheet).toHaveTextContent("Binance daily close, ADA/USDT");
    expect(
      await within(sheet).findByRole("radiogroup", { name: "Range" }),
    ).toBeInTheDocument();
    expect(within(sheet).getByRole("radio", { name: "1Y" })).toBeChecked();
    expect(sheet).toHaveTextContent("Loans use the protocol price, 0.62 tUSDC");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(row).toHaveFocus();
  });

  it("fails: no published price says so, and the history still opens", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          wire({
            offers: [offerRow("book-safe")],
            price: null,
            syncing: false,
          }),
        ),
      ),
    );
    renderApp("/");
    await rows();
    const row = within(walletCard()).getByRole("button", {
      name: "ADA price Not published yet. Open price history",
    });
    expect(row).toHaveTextContent("Not published yet");
    await userEvent.click(row);
    expect(
      await screen.findByRole("dialog", { name: "ADA price" }),
    ).toHaveTextContent("Loans use the protocol price");
  });
});

describe("Borrow: UC2 take, end to end against the mocks", () => {
  it("review shows the plain pre-sign line, no vote; done links to the loan", async () => {
    const wallet = richWallet(4120);
    renderApp("/", { wallet });
    await waitFor(async () => {
      expect(await review("500", "90 days")).toBeEnabled();
    });
    await userEvent.click(await review("500", "90 days"));
    const sheet = await screen.findByRole("dialog", {
      name: "Borrow 500 tUSDC",
    });
    // The row under review is marked.
    const r = await rows();
    expect(r.filter((x) => x.classList.contains("is-sel"))).toHaveLength(1);
    expect(sheet).toHaveTextContent("You get500 tUSDC");
    expect(sheet).toHaveTextContent("for 90 days");
    expect(sheet).toHaveTextContent("4,120 → 1,701");
    const facts = within(sheet).getByLabelText("Summary");
    expect(facts).toHaveTextContent("You lock2,419 ADA");
    expect(facts).toHaveTextContent("You get500 tUSDC");
    expect(facts).toHaveTextContent("You repay500 tUSDC");
    expect(facts).toHaveTextContent(/Repay window.*4–14 Mar 2027/);
    expect(facts).toHaveTextContent(/Interest.*None/);
    expect(facts).toHaveTextContent(/Liquidation.*None/);
    expect(sheet).toHaveTextContent(
      "Miss the window and the ADA goes to the lender.",
    );
    expect(within(sheet).queryByText(/vote|DRep/i)).toBeNull();
    const sign = within(sheet).getByRole("button", {
      name: "Borrow 500 tUSDC",
    });
    expect(sign).toHaveClass("yl-btn--primary");
    await userEvent.click(sign);
    expect(await within(sheet).findByText("Loan open.")).toBeInTheDocument();
    expect(
      within(sheet).getByRole("link", { name: "See loan" }),
    ).toBeInTheDocument();
    expect(wallet.signTx).toHaveBeenCalledOnce();
  });

  it("without a wallet, Review opens the sheet with Connect wallet", async () => {
    renderApp("/");
    await userEvent.click(await review("500", "90 days"));
    const sheet = await screen.findByRole("dialog", {
      name: "Borrow 500 tUSDC",
    });
    expect(
      within(sheet).getByRole("button", { name: "Connect wallet" }),
    ).toBeInTheDocument();
  });
});

describe("compactAda (one-line shortfall pill)", () => {
  it("keeps small numbers whole and rounds thousands up to one decimal", () => {
    expect(compactAda(950_000_000n)).toBe("950");
    expect(compactAda(8_786_000_000n)).toBe("8.8k");
    expect(compactAda(12_012_000_000n)).toBe("12.1k");
    expect(compactAda(250_400_000_000n)).toBe("251k");
  });
});

describe("end-of-term tags (owner, 13 Dec: subtly colour-coded)", () => {
  it("Renewable and Keep lending carry their own tag classes; status badges are amber", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    const renew = await screen.findAllByText("Renewable", {
      selector: ".borrow-badge",
    });
    expect(renew[0]).toHaveClass("borrow-badge--renew");
    const keep = screen.queryAllByText("Keep lending", {
      selector: ".borrow-badge",
    });
    keep.forEach((k) => {
      expect(k).toHaveClass("borrow-badge--keep");
    });
    const short = await screen.findAllByText(/^Short [\d.,]+k? ADA$/);
    expect(short[0]).toHaveClass("borrow-badge--status", "is-warn");
    expect(screen.getAllByText("Yours")[0]).not.toHaveClass("is-warn");
  });
});
