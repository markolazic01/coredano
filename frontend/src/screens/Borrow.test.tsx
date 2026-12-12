// Borrow (spec/v1.md 7; UC2): the offer book with badges, the pre-sign
// summary, and the optional DRep picker.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  configFixture,
  MOCK_DREP,
  priceFixture,
  wire,
} from "../lib/api/mocks/fixtures";
import { offerRow } from "../test/views";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { renderApp, richWallet } from "../test/render";

setupMockServer();

const rows = async () => {
  const table = await screen.findByRole("table");
  return within(table).getAllByRole("row").slice(1);
};
const best = () => screen.getByRole("region", { name: "Best for you" });

describe("Borrow: the promise", () => {
  it("says no interest, no liquidation, and the vote stays, with 3 steps on a first visit", async () => {
    renderApp("/");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Cash for your ADA.Keep it staked.",
    );
    expect(
      screen.getByText(
        "No interest. No liquidation. Your ADA keeps voting for you.",
      ),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("list", { name: "How a loan works" }),
      ).getAllByRole("listitem"),
    ).toHaveLength(3);
    await rows();
  });

  it("collapses the steps after the first visit", async () => {
    localStorage.setItem("yieldloan.seen", "1");
    renderApp("/");
    await rows();
    expect(
      screen.queryByRole("list", { name: "How a loan works" }),
    ).not.toBeInTheDocument();
  });

  it("shows the published price and the market line", async () => {
    renderApp("/");
    expect(
      await screen.findByText(
        /1 ADA = 0\.62 tUSDC, published by the protocol 2 min ago/,
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/9 active loans · 2 defaults/),
    ).toBeInTheDocument();
  });
});

describe("Borrow: the offer book (only waiting offers)", () => {
  it("one row per waiting offer, with the end-of-term badge, ratio, lock and risk", async () => {
    renderApp("/");
    const r = await rows();
    expect(r).toHaveLength(7);
    const renewable = r.find((x) => x.textContent.includes("Renewable"));
    expect(renewable).toHaveTextContent("1,000 tUSDC");
    expect(renewable).toHaveTextContent("180 d");
    expect(renewable).toHaveTextContent("4,032 ADA");
    expect(renewable).toHaveTextContent("250%");
    expect(renewable).toHaveTextContent("Aggressive");
    expect(r.some((x) => x.textContent.includes("Keep lending"))).toBe(true);
    expect(r.some((x) => x.textContent.includes("Pay back"))).toBe(true);
  });

  it("without a wallet: says once to connect, and the best card asks to connect", async () => {
    renderApp("/");
    await rows();
    expect(screen.getAllByText(/Connect to check/)).toHaveLength(1);
    expect(within(best()).getByRole("button")).toHaveTextContent(
      "Connect wallet",
    );
    expect(
      screen.getByRole("switch", { name: "Only offers I can take" }),
    ).toBeDisabled();
  });

  it("with a wallet: Best for you is the closest fillable offer, with the promise line", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await waitFor(() => {
      expect(best()).toHaveTextContent("500 tUSDC for 90 days");
    });
    expect(best()).toHaveTextContent(
      "Lock 2,419 ADA · repay 500 tUSDC by 11 Mar 2027 · no interest · no liquidation",
    );
    expect(best()).toHaveTextContent("keeps your vote");
  });

  it("marks own offers and the ADA shortfall; those open the position page", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await waitFor(async () => {
      expect(
        (await rows()).some((x) => x.textContent.includes("Your offer")),
      ).toBe(true);
    });
    const r = await rows();
    expect(r.some((x) => /Need [\d,]+ more ADA/.test(x.textContent))).toBe(
      true,
    );
    const own = r.find((x) => x.textContent.includes("Your offer"));
    expect(
      own && within(own).getByRole("link", { name: /^Open the/ }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/positions\//) as unknown as string,
    );
  });

  it("filters by end of term, ratio and term, and says how many are hidden", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await rows();
    await userEvent.selectOptions(screen.getByLabelText("Ends"), "renewable");
    expect(await rows()).toHaveLength(1);
    expect(screen.getByText("6 hidden by the filters")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Ends"), "any");
    await userEvent.selectOptions(screen.getByLabelText("Collateral"), "40000");
    expect(await rows()).toHaveLength(2);
    await userEvent.click(screen.getByRole("radio", { name: "30 d" }));
    expect(await rows()).toHaveLength(2);
    await userEvent.click(screen.getByRole("radio", { name: "180 d" }));
    expect(
      screen.getByText("No offers match these filters."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(await rows()).toHaveLength(7);
  });

  it("only offers I can take, and the closest shortfall when none", async () => {
    renderApp("/", { wallet: richWallet(100) });
    await rows();
    await userEvent.click(
      screen.getByRole("switch", { name: "Only offers I can take" }),
    );
    expect(
      await screen.findByText(
        /No offers you can take\. Closest needs [\d,]+ more ADA\./,
      ),
    ).toBeInTheDocument();
  });

  it("sorts biggest first", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await rows();
    await userEvent.selectOptions(screen.getByLabelText("Sort"), "biggest");
    expect((await rows())[0]).toHaveTextContent("4,000");
  });

  it("an invalid ask says how to write it", async () => {
    renderApp("/");
    await rows();
    await userEvent.clear(screen.getByLabelText("I want"));
    await userEvent.type(screen.getByLabelText("I want"), "lots");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter an amount, like 500.",
    );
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
    expect(await screen.findByText("No offers yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Be the first lender →" }),
    ).toHaveAttribute("href", "/lend");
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
        "The price is being updated. Try again in a minute.",
        { selector: "p.notice" },
      ),
    ).toBeInTheDocument();
    await waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Price updating");
    });
    expect(
      screen.queryByRole("region", { name: "Best for you" }),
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
      expect((await rows())[0]).toHaveTextContent("Loans paused");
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

describe("Borrow: UC2 take, end to end against the mocks", () => {
  it("review shows the plain pre-sign line; the DRep is optional; done links to the loan", async () => {
    const wallet = richWallet(4120);
    renderApp("/", { wallet });
    await waitFor(() => {
      expect(within(best()).getByRole("button")).toHaveTextContent(
        "Borrow 500 tUSDC",
      );
    });
    await userEvent.click(within(best()).getByRole("button"));
    const sheet = await screen.findByRole("dialog", {
      name: "Borrow 500 tUSDC",
    });
    expect(sheet).toHaveTextContent(
      "You lock 2,419 ADA · you get 500 tUSDC · you repay 500 tUSDC by 11 Mar 2027 · no interest · no liquidation · your ADA keeps your vote · miss the date and the ADA goes to the lender.",
    );
    await userEvent.click(within(sheet).getByText("Your vote (optional)"));
    await userEvent.click(within(sheet).getByLabelText(/^A DRep/));
    await userEvent.type(
      within(sheet).getByPlaceholderText("drep1…"),
      MOCK_DREP,
    );
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Borrow 500 tUSDC" }),
    );
    expect(
      await within(sheet).findByText(/^Loan open\. Repay 500 tUSDC between/),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByRole("link", { name: "See loan" }),
    ).toBeInTheDocument();
    expect(wallet.signTx).toHaveBeenCalledOnce();
  });
});
