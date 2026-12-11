import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { configFixture } from "../lib/api/mocks/fixtures";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, renderApp, richWallet } from "../test/render";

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
const rows = async () => {
  const table = await screen.findByRole("table");
  return within(table).getAllByRole("row").slice(1);
};

describe("Borrow: the promise (first-timer understands in 30 s)", () => {
  it("says staking rewards pay the loan and there is no liquidation, with the 3 steps", async () => {
    renderApp("/");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Borrow dollars.Keep your ADA staked.",
    );
    expect(screen.getByText(/No liquidations\. Ever\./)).toBeInTheDocument();
    const strip = screen.getByRole("list", { name: "How a loan works" });
    expect(within(strip).getAllByRole("listitem")).toHaveLength(3);
    await rows();
  });

  it("collapses the 3 steps after the first visit", async () => {
    localStorage.setItem("yieldloan.seen", "1");
    renderApp("/");
    expect(
      screen.queryByRole("list", { name: "How a loan works" }),
    ).not.toBeInTheDocument();
    await rows();
  });
});

describe("Borrow: no wallet", () => {
  it("shows every offer with 'Connect to check', a Connect CTA, and the filter off", async () => {
    renderApp("/");
    const r = await rows();
    expect(r).toHaveLength(6);
    // Said once under the table, not six times.
    expect(screen.getAllByText(/Connect to check/)).toHaveLength(1);
    expect(
      within(screen.getByRole("region", { name: "Best for you" })).getByRole(
        "button",
      ),
    ).toHaveTextContent("Connect wallet");
    expect(
      screen.getByRole("switch", { name: "Only offers I can fill" }),
    ).toBeDisabled();
    expect(
      await screen.findByText(
        /tUSDC on offer · 3 lenders · 1 default · ADA \$0\.62/,
      ),
    ).toBeInTheDocument();
  });

  it("never says 'Loading…' while offers load: a skeleton with real geometry", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, async () => {
        await delay(400);
        return HttpResponse.json({ offers: [] });
      }),
    );
    renderApp("/");
    expect(
      await screen.findByRole("status", { name: "Loading offers" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Loading…/)).not.toBeInTheDocument();
  });
});

describe("Borrow: with a wallet (fillability)", () => {
  it("ranks fillable first, gives a numeric reason for the rest, and marks your own offer", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: /^Borrow .* for / }),
      ).toHaveLength(4);
    });
    // A fillable row needs no pill: its Borrow button says it.
    expect(screen.queryByText("You can fill this")).not.toBeInTheDocument();
    const need = screen.getByText("Need 882 more ADA");
    expect(need).toHaveAttribute(
      "title",
      "Needs 5,002 incl. ~2 ADA network costs. You have 4,120.",
    );
    expect(screen.getByText("Your offer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    const r = await rows();
    expect(
      within(r[0] ?? document.body).getByRole("button", { name: /^Borrow / }),
    ).toBeInTheDocument();
    expect(screen.getByText(/to lock/)).toHaveTextContent(
      "You have 4,120 ADA to lock",
    );
  });

  it("promotes the best fillable offer and opens the sheet in one click", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    const best = await screen.findByRole("region", { name: "Best for you" });
    await waitFor(() => {
      expect(within(best).getByRole("button")).toHaveTextContent(
        /^Borrow [\d,]+ tUSDC$/,
      );
    });
    await userEvent.click(within(best).getByRole("button"));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "No liquidation, ever.",
    );
  });

  it("a different term is a tag, never a filter", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await rows();
    expect(screen.getAllByText("Different term").length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("radio", { name: "Any" }));
    expect(screen.queryByText("Different term")).not.toBeInTheDocument();
    expect(await rows()).toHaveLength(6);
  });

  it("the filter hides unfillable rows, counts them, persists, and Show brings them back", async () => {
    const first = renderApp("/", { wallet: richWallet(4120) });
    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: /^Borrow .* for / }),
      ).toHaveLength(4);
    });
    await userEvent.click(
      screen.getByRole("switch", { name: "Only offers I can fill" }),
    );
    expect(await rows()).toHaveLength(4);
    expect(
      screen.getByText("2 hidden: you can't fill them yet"),
    ).toBeInTheDocument();
    first.unmount();
    renderApp("/", { wallet: richWallet(4120) });
    await waitFor(() => {
      expect(
        screen.getByRole("switch", { name: "Only offers I can fill" }),
      ).toHaveAttribute("aria-checked", "true");
    });
    await userEvent.click(await screen.findByRole("button", { name: "Show" }));
    expect(await rows()).toHaveLength(6);
  });

  it("when the filter hides everything, says how close the nearest offer is", async () => {
    localStorage.setItem("yieldloan.onlyFillable", "true");
    renderApp("/", { wallet: richWallet(900) });
    expect(
      await screen.findByText(
        "No offers you can fill. Closest needs 102 more ADA.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(await rows()).toHaveLength(6);
  });

  it("flags a wallet without a collateral UTxO and offers test funds", async () => {
    renderApp("/", { wallet: richWallet(4) });
    expect(
      await screen.findByText(/needs a pure-ADA coin of 5 ADA/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Get test funds" }),
    ).toBeInTheDocument();
  });

  it("flags a missing collateral UTxO per row when the ADA is there", async () => {
    const w = richWallet(4120, 0, {
      getUtxos: () =>
        Promise.resolve([
          {
            input: { txHash: "x", outputIndex: 0 },
            output: {
              address: "a",
              amount: [
                { unit: "lovelace", quantity: "4120000000" },
                { unit: "other", quantity: "1" },
              ],
            },
          },
        ]),
    });
    renderApp("/", { wallet: w });
    expect(
      (await screen.findAllByText("Needs a 5 ADA collateral UTxO")).length,
    ).toBeGreaterThan(0);
  });

  it("rejects an ask that is not a number", async () => {
    renderApp("/");
    const input = await screen.findByRole("textbox", { name: "I want" });
    await userEvent.clear(input);
    await userEvent.type(input, "abc");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter an amount, like 500.",
    );
  });

  it("on the wrong network: a sticky bar and 'Wrong network' on every row", async () => {
    const w = richWallet(4120, 0, {
      check: () =>
        Promise.resolve({
          address: fakeWallet().address,
          stakeAddress: undefined,
          networkOk: false,
        }),
    });
    renderApp("/", { wallet: w });
    expect(
      await screen.findByText(/Your wallet is on another network/),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText("Wrong network").length).toBeGreaterThan(0);
    });
  });
});

describe("Borrow: global states", () => {
  it("empty book: be the first lender", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json({ offers: [] }),
      ),
    );
    renderApp("/");
    expect(await screen.findByText("No offers yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Be the first lender →" }),
    ).toHaveAttribute("href", "/lend");
  });

  it("error: a plain cause and Retry that recovers", async () => {
    fail("/api/offers");
    renderApp("/");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server broke.",
    );
    server.resetHandlers();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await rows()).toHaveLength(6);
  });

  it("paused: a banner and 'Loans paused' pills", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({ ...configFixture, paused: true }),
      ),
    );
    renderApp("/", { wallet: richWallet(4120) });
    expect(
      await screen.findByText(
        "New loans are paused. Existing loans are unaffected.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText("Loans paused").length).toBeGreaterThan(0);
    });
  });

  it("no ADA price yet: says so and waits", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({ ...configFixture, adaUsd: null }),
      ),
    );
    renderApp("/");
    expect(
      await screen.findByText(/The ADA price is not available yet/),
    ).toBeInTheDocument();
  });
});
