// UC9 with several position tokens per wallet, on both sides: the portfolio and the position
// page act on exactly the token of the position and side shown, before and after one moves away.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  MOCK_ADDRESS,
  MOCK_BORROWER,
  MOCK_PAYOUT,
  portfolioOf,
  wire,
} from "../lib/api/mocks/fixtures";
import { fixtureId } from "../lib/api/mocks/ids";
import type { PortfolioItem } from "../lib/api/schemas";
import { mockTxBuilders, type WalletInputs } from "../lib/tx/builders";
import { trackedStore, type Tracked } from "../lib/tx/machine";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, NOW, renderApp, richWallet } from "../test/render";
import { view } from "../test/views";

setupMockServer();

type Item = PortfolioItem & { position: unknown };
const LENT = fixtureId("lender-lent");
const mine = () => portfolioOf([MOCK_ADDRESS]) as Item[];
/** The borrower token of `lender-lent`, as if the wallet had bought it too. */
const lentBorrower = (): Item => {
  const b = (portfolioOf([MOCK_BORROWER]) as Item[]).find(
    (i) => i.positionId === LENT && i.side === "borrower",
  );
  if (b === undefined) throw new Error("no borrower token for lender-lent");
  return { ...b, heldBy: MOCK_ADDRESS };
};
const serve = (items: Item[]) => {
  server.use(
    http.get(`${TEST_API}/api/portfolio`, () =>
      HttpResponse.json(wire({ items, syncing: false })),
    ),
  );
};
/** Builders that record each transfer they are asked for. */
function recording() {
  const sent: { positionId: string; unit: string; to: string }[] = [];
  const builders = {
    ...mockTxBuilders(),
    transfer: (
      w: WalletInputs,
      a: { positionId: string; unit: string; to: string },
    ) => {
      sent.push(a);
      return mockTxBuilders().transfer(w, a);
    },
  };
  return { sent, builders };
}

async function transferFrom(region: HTMLElement, side: string) {
  await userEvent.click(
    within(region).getByRole("button", { name: "Transfer" }),
  );
  const form = screen.getByRole("form", { name: "Transfer" });
  expect(
    screen.getByRole("dialog", { name: `Transfer ${side} side` }),
  ).toContainElement(form);
  await userEvent.type(
    within(form).getByPlaceholderText("addr_test1…"),
    MOCK_PAYOUT,
  );
  await userEvent.click(
    within(form).getByRole("button", { name: "Review transfer" }),
  );
  const name = `Transfer the ${side} token`;
  const sheet = await screen.findByRole("dialog", { name });
  await userEvent.click(within(sheet).getByRole("button", { name }));
}

describe("UC9 portfolio with several tokens per wallet", () => {
  it("UC9 one lender token transferred away: only its card leaves; every other card stays, both sides", async () => {
    const before = mine();
    const lending = before.filter((i) => i.side === "lender").length;
    const borrowing = before.filter((i) => i.side === "borrower").length;
    serve(
      before.filter((i) => !(i.positionId === LENT && i.side === "lender")),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    const sideGroup = await screen.findByRole("radiogroup", { name: "Side" });
    expect(
      within(sideGroup).getByRole("radio", {
        name: new RegExp(`Lending\\s*${String(lending - 1)}`),
      }),
    ).toBeChecked();
    expect(
      within(sideGroup).getByRole("radio", {
        name: new RegExp(`Borrowing\\s*${String(borrowing)}`),
      }),
    ).toBeInTheDocument();
    const ids = [...document.querySelectorAll("[data-position-id]")].map((e) =>
      e.getAttribute("data-position-id"),
    );
    expect(ids).not.toContain(LENT);
    for (const i of before.filter(
      (x) => x.side === "lender" && x.positionId !== LENT,
    ))
      expect(ids).toContain(i.positionId);
  });

  it("UC9 both sides of one loan held: one card per token; after the lender side moves, the borrower card stays", async () => {
    serve([...mine(), lentBorrower()]);
    const first = renderApp("/portfolio", { wallet: fakeWallet() });
    const sideGroup = await screen.findByRole("radiogroup", { name: "Side" });
    const count = (side: "Lending" | "Borrowing") =>
      Number(
        within(sideGroup)
          .getByRole("radio", { name: new RegExp(side) })
          .textContent.replace(/\D/g, ""),
      );
    const lending = count("Lending");
    const borrowing = count("Borrowing");
    first.unmount();
    serve([
      ...mine().filter((i) => !(i.positionId === LENT && i.side === "lender")),
      lentBorrower(),
    ]);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const after = await screen.findByRole("radiogroup", { name: "Side" });
    expect(
      within(after).getByRole("radio", {
        name: new RegExp(`Lending\\s*${String(lending - 1)}`),
      }),
    ).toBeInTheDocument();
    expect(
      within(after).getByRole("radio", {
        name: new RegExp(`Borrowing\\s*${String(borrowing)}`),
      }),
    ).toBeInTheDocument();
  });
});

describe("UC9 position page with several tokens per wallet", () => {
  it("UC9 both sides held: each side's Transfer sends that side's token of this position, nothing else", async () => {
    serve([...mine(), lentBorrower()]);
    const { sent, builders } = recording();
    renderApp(`/positions/${LENT}`, {
      wallet: richWallet(4120),
      deps: { builders },
    });
    await transferFrom(
      await screen.findByRole("region", { name: "Your borrower side" }),
      "borrower",
    );
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).toMatchObject({
      positionId: LENT,
      unit: view("lender-lent").units.borrower,
      to: MOCK_PAYOUT,
    });
  });

  it("UC9 both sides held: Transfer under Lender actions sends the lender token", async () => {
    serve([...mine(), lentBorrower()]);
    const { sent, builders } = recording();
    renderApp(`/positions/${LENT}`, {
      wallet: richWallet(4120),
      deps: { builders },
    });
    await transferFrom(
      await screen.findByRole("group", { name: "Lender actions" }),
      "lender",
    );
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).toMatchObject({
      positionId: LENT,
      unit: view("lender-lent").units.lender,
    });
  });

  it("UC9 after the lender side moved away: the page offers the borrower side only, and its Transfer sends the borrower token", async () => {
    serve([
      ...mine().filter((i) => !(i.positionId === LENT && i.side === "lender")),
      lentBorrower(),
    ]);
    const { sent, builders } = recording();
    renderApp(`/positions/${LENT}`, {
      wallet: richWallet(4120),
      deps: { builders },
    });
    const r = await screen.findByRole("region", { name: "Your borrower side" });
    expect(screen.queryByRole("group", { name: "Lender actions" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Your lender side" }),
    ).toBeNull();
    await transferFrom(r, "borrower");
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.unit).toBe(view("lender-lent").units.borrower);
  });

  it("UC9 an old borrower token of the same position listed first: Transfer still sends the current one", async () => {
    const current = lentBorrower();
    const old: Item = {
      ...current,
      unit: `${current.unit.slice(0, -8)}deadbeef`,
      cycle: (current.cycle ?? 1) - 1,
      current: false,
    };
    serve([old, current]);
    const { sent, builders } = recording();
    renderApp(`/positions/${LENT}`, {
      wallet: richWallet(4120),
      deps: { builders },
    });
    await transferFrom(
      await screen.findByRole("region", { name: "Your borrower side" }),
      "borrower",
    );
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.unit).toBe(current.unit);
  });
});

/** A transfer this tab sent: the wallet accepted it; the backend may not have seen it yet. */
const sentTransfer = (
  key: "lender-lent" | "lender-waiting",
  o: Partial<Tracked> = {},
): Tracked => ({
  txHash: "e".repeat(64),
  kind: "transfer",
  name: fixtureId(key),
  unit: view(key).units.lender,
  from: MOCK_ADDRESS,
  title: "Transfer the lender token",
  doneText: "Sent.",
  submittedAt: NOW,
  deadline: NOW + 3_600_000,
  status: "confirming",
  dismissed: false,
  ...o,
});
const cardIds = () =>
  [...document.querySelectorAll("[data-position-id]")].map((e) =>
    e.getAttribute("data-position-id"),
  );

describe("UC9 TX-7 after a transfer, every page shows the token gone from the sender", () => {
  it("TX-7 sender before the backend indexes it: the portfolio drops that one card at once, keeps the rest", async () => {
    trackedStore.save(sessionStorage, [sentTransfer("lender-lent")]);
    const all = mine();
    serve(all);
    renderApp("/portfolio", { wallet: fakeWallet() });
    const lending = all.filter((i) => i.side === "lender").length;
    const sideGroup = await screen.findByRole("radiogroup", { name: "Side" });
    await waitFor(() => {
      expect(cardIds()).not.toContain(LENT);
    });
    expect(
      within(sideGroup).getByRole("radio", {
        name: new RegExp(`Lending\\s*${String(lending - 1)}`),
      }),
    ).toBeInTheDocument();
    for (const i of all.filter(
      (x) => x.side === "lender" && x.positionId !== LENT,
    ))
      expect(cardIds()).toContain(i.positionId);
  });

  it("TX-7 sender before index: the position page no longer offers the lender side", async () => {
    trackedStore.save(sessionStorage, [sentTransfer("lender-lent")]);
    serve([...mine(), lentBorrower()]);
    renderApp(`/positions/${LENT}`, { wallet: richWallet(4120) });
    await screen.findByRole("region", { name: "Your borrower side" });
    expect(screen.queryByRole("group", { name: "Lender actions" })).toBeNull();
  });

  it("TX-7 sender before index: Lend's Your offers drops a sent offer, keeps the others", async () => {
    trackedStore.save(sessionStorage, [sentTransfer("lender-waiting")]);
    serve(mine());
    renderApp("/lend", { wallet: fakeWallet() });
    const offers = await screen.findByRole("region", { name: "Your offers" });
    await waitFor(() => {
      expect(
        offers.querySelectorAll("[data-position-id]").length,
      ).toBeGreaterThan(0);
    });
    const ids = [...offers.querySelectorAll("[data-position-id]")].map((e) =>
      e.getAttribute("data-position-id"),
    );
    expect(ids).not.toContain(fixtureId("lender-waiting"));
  });

  it("TX-7 sender after index: the backend no longer lists it and nothing comes back", async () => {
    trackedStore.save(sessionStorage, [
      sentTransfer("lender-lent", { status: "done" }),
    ]);
    serve(
      mine().filter((i) => !(i.positionId === LENT && i.side === "lender")),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    await screen.findByRole("radiogroup", { name: "Side" });
    expect(cardIds()).not.toContain(LENT);
  });

  it("TX-7 a dropped transfer never happened: the card is back", async () => {
    trackedStore.save(sessionStorage, [
      sentTransfer("lender-lent", { status: "dropped" }),
    ]);
    serve(mine());
    renderApp("/portfolio", { wallet: fakeWallet() });
    await screen.findByRole("radiogroup", { name: "Side" });
    expect(cardIds()).toContain(LENT);
  });

  it("TX-7 the receiver (another wallet in this tab) sees the token it got, even while the sender's transfer is live", async () => {
    trackedStore.save(sessionStorage, [sentTransfer("lender-lent")]);
    const got = mine().filter(
      (i) => i.positionId === LENT && i.side === "lender",
    );
    serve(got.map((i) => ({ ...i, heldBy: MOCK_PAYOUT })));
    renderApp("/portfolio", { wallet: fakeWallet({ address: MOCK_PAYOUT }) });
    await waitFor(() => {
      expect(cardIds()).toContain(LENT);
    });
  });
});

describe("TX-8 wallet figures after this tab's own transaction", () => {
  it("TX-8 a wallet that still lists the spent UTxOs shows no figures until it lists the transaction's change", async () => {
    const { MOCK_TX_HASH } = await import("../lib/api/mocks/fixtures");
    let caughtUp = false;
    const stale = richWallet(4120);
    const fresh = richWallet(4119);
    const wallet = richWallet(4120, 0, {
      getUtxos: async () =>
        caughtUp
          ? (await fresh.getUtxos()).map((u) => ({
              ...u,
              input: { txHash: MOCK_TX_HASH, outputIndex: 1 },
            }))
          : stale.getUtxos(),
    });
    serve(mine());
    renderApp(`/positions/${LENT}`, { wallet });
    const chip = () =>
      screen.getByRole("button", { name: /^Wallet Test wallet/ });
    await waitFor(() => {
      expect(chip()).toHaveTextContent("4,120 ADA");
    });
    await transferFrom(
      await screen.findByRole("group", { name: "Actions" }),
      "lender",
    );
    await waitFor(() => {
      expect(chip()).not.toHaveTextContent("4,120 ADA");
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(chip()).not.toHaveTextContent("4,120 ADA");
    caughtUp = true;
    await waitFor(
      () => {
        expect(chip()).toHaveTextContent("4,119 ADA");
      },
      { timeout: 5000 },
    );
  });
});

describe("TX-8 wallet figures after a transaction this tab did not build", () => {
  it("TX-8 a demo wallet (no account check) re-reads its coins on the pulse: an incoming transfer shows", async () => {
    let received = false;
    const before = richWallet(4120);
    const after = richWallet(4122);
    const wallet = richWallet(4120, 0, {
      getUtxos: () => (received ? after.getUtxos() : before.getUtxos()),
    });
    expect(wallet.check).toBeUndefined();
    serve(mine());
    renderApp("/portfolio", { wallet });
    const chip = () =>
      screen.getByRole("button", { name: /^Wallet Test wallet/ });
    await waitFor(() => {
      expect(chip()).toHaveTextContent("4,120 ADA");
    });
    received = true;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(chip()).toHaveTextContent("4,122 ADA");
    });
  });
});
