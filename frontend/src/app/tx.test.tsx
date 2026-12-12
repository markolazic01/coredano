import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import {
  eventsOf,
  MOCK_DREP,
  MOCK_TX_HASH,
  priceFixture,
  wire,
} from "../lib/api/mocks/fixtures";
import { offerRow, view } from "./../test/views";
import { mockTxBuilders } from "../lib/tx/builders";
import { trackedStore, type Tracked } from "../lib/tx/machine";
import type { TxAction } from "../lib/tx/summary";
import { WalletError, type ConnectedWallet } from "../lib/wallet/types";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { NOW, renderInTx, richWallet } from "../test/render";
import type { AppDeps } from "./deps";
import { deadlineFor, useTx } from "./tx";
import { configSchema } from "../lib/api/schemas";
import { configFixture } from "../lib/api/mocks/fixtures";

setupMockServer();

const offer = offerRow("book-safe");
const loan = view("borrower-window");
const ACCEPT: TxAction = { kind: "take", offer, drep: null };
const TITLE = "Borrow 500 tUSDC";
/** the position as the API serves it, with these events */
const withEvents = (events: { type: string; txHash: string }[]) =>
  HttpResponse.json(
    wire({
      ...offer,
      events: events.map((e) => ({ ...e, time: 0, cycle: 0, detail: {} })),
    }),
  );

function Start({
  action,
  confirmed = false,
}: {
  action: TxAction;
  confirmed?: boolean;
}) {
  const { start } = useTx();
  return (
    <button
      type="button"
      onClick={() => {
        start(action, { confirmed });
      }}
    >
      Start
    </button>
  );
}

function open(
  action: TxAction,
  opts: {
    wallet?: ConnectedWallet | null;
    deps?: Partial<AppDeps>;
    confirmed?: boolean;
  } = {},
) {
  const view = renderInTx(
    <Start action={action} confirmed={opts.confirmed ?? false} />,
    {
      wallet: opts.wallet === undefined ? richWallet(4120) : opts.wallet,
      ...(opts.deps ? { deps: opts.deps } : {}),
      extra: [{ path: "/portfolio", element: <p>Portfolio page</p> }],
    },
  );
  return {
    view,
    click: () => userEvent.click(screen.getByRole("button", { name: "Start" })),
  };
}

const indexedAfter = (n: number) => {
  let calls = 0;
  server.use(
    http.get(`${TEST_API}/api/positions/:name`, () => {
      calls++;
      return withEvents(
        calls > n ? [{ type: "taken", txHash: MOCK_TX_HASH }] : [],
      );
    }),
  );
};

describe("the sheet: review", () => {
  it("UC2: shows before → after and the one-line promise, and signs nothing yet", async () => {
    const wallet = richWallet(4120);
    const { click } = open(ACCEPT, { wallet });
    await click();
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("4,120 → 1,701");
    });
    expect(dialog).toHaveTextContent("0 → 500");
    expect(dialog).toHaveTextContent(
      "You lock 2,419 ADA · you get 500 tUSDC · you repay 500 tUSDC by 11 Mar 2027 · no interest · no liquidation · your ADA keeps your vote · miss the date and the ADA goes to the lender.",
    );
    expect(within(dialog).getByRole("button", { name: TITLE })).toBeEnabled();
    expect(wallet.signTx).not.toHaveBeenCalled();
  });

  it("UC2: the optional DRep picker edits what is signed; an invalid id blocks signing", async () => {
    let taken: unknown = null;
    const builders = {
      ...mockTxBuilders(),
      take: (_w: unknown, a: { positionId: string; drep: unknown }) => {
        taken = a.drep;
        return mockTxBuilders().take(_w as never, a as never);
      },
    };
    const { click } = open(ACCEPT, { deps: { builders } });
    await click();
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    await userEvent.click(within(dialog).getByText("Your vote (optional)"));
    await userEvent.click(within(dialog).getByLabelText(/^A DRep/));
    await userEvent.type(
      within(dialog).getByPlaceholderText("drep1…"),
      "drep1nope",
    );
    expect(
      within(dialog).getByText("Enter a DRep id (drep1…), or pick Abstain."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: TITLE })).toBeDisabled();
    await userEvent.clear(within(dialog).getByPlaceholderText("drep1…"));
    await userEvent.type(
      within(dialog).getByPlaceholderText("drep1…"),
      MOCK_DREP,
    );
    const sign = within(dialog).getByRole("button", { name: TITLE });
    expect(sign).toBeEnabled();
    await userEvent.click(sign);
    await waitFor(() => {
      expect(taken).toEqual({ kind: "drep", id: MOCK_DREP });
    });
  });

  it("a stale price blocks signing (spec 4.3)", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          wire({
            offers: [offer],
            price: { ...priceFixture, fresh: false },
            syncing: false,
          }),
        ),
      ),
    );
    const { click } = open(ACCEPT);
    await click();
    expect(
      await screen.findByText(
        "The price is being updated. Try again in a minute.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: TITLE })).toBeDisabled();
  });

  it("without a wallet: a Connect button inside the sheet opens the picker (TX-6)", async () => {
    const { click } = open(ACCEPT, { wallet: null });
    await click();
    const dialog = await screen.findByRole("dialog", {
      name: TITLE,
    });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Connect wallet" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Connect a wallet" }),
    ).toBeInTheDocument();
  });

  it("config error: shows it with Retry instead of loading forever (TX-6)", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json(
          { error: { code: "x", message: "Config is down." } },
          { status: 500 },
        ),
      ),
    );
    const { click } = open(ACCEPT);
    await click();
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Config is down.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Retry" }),
    ).toBeInTheDocument();
  });

  it("an offer that left the book while open: 'Taken a moment ago'", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json(
          wire({ offers: [], price: priceFixture, syncing: false }),
        ),
      ),
    );
    const { click } = open(ACCEPT);
    await click();
    expect(
      await screen.findByText("This offer was taken by someone else. Refresh."),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Back to offers" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Esc closes and focus returns to what opened it", async () => {
    const { click } = open(ACCEPT);
    await click();
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toHaveFocus();
  });
});

describe("the stepper", () => {
  it("UC2: is done only once indexed: success copy, See loan, Add to calendar", async () => {
    indexedAfter(2);
    const wallet = richWallet(4120);
    const { click } = open(ACCEPT, { wallet });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(
      await screen.findByText("Confirming. Usually 20–60 s."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/^Loan open\. Repay 500 tUSDC between/),
    ).toBeInTheDocument();
    expect(wallet.signTx).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Add to calendar" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See loan" })).toHaveAttribute(
      "href",
      `/positions/${offer.id}`,
    );
  });

  it("declined: nothing was sent, try again", async () => {
    const submit = vi.fn();
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    const wallet = richWallet(4120, 0, {
      signTx: () =>
        Promise.reject(
          new WalletError("sign-declined", "You declined to sign."),
        ),
    });
    const { click } = open(ACCEPT, { wallet });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(
      await screen.findByText("You declined in your wallet. Nothing was sent."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it("race: someone took this offer first (FORM-1; YieldLoanError gone)", async () => {
    const gone = Object.assign(new Error("gone"), {
      name: "YieldLoanError",
      code: "gone",
      retryAt: null,
    });
    const builders = {
      ...mockTxBuilders(),
      take: () => Promise.reject(gone),
    };
    const { click } = open(ACCEPT, { deps: { builders } });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(
      await screen.findByText(
        "This offer was taken by someone else. Refresh and pick another.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
  });

  it("a build error is shown plainly with details and a retry (ERR-1)", async () => {
    const builders = {
      ...mockTxBuilders(),
      take: () => Promise.reject(new Error("UTxO Balance Insufficient")),
    };
    const { click } = open(ACCEPT, { deps: { builders } });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your wallet doesn't hold enough for this",
    );
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("slow: after 90 s it is safe to close, and a toast keeps going", async () => {
    let clock = NOW;
    server.use(
      http.get(`${TEST_API}/api/positions/:name`, () => withEvents([])),
    );
    const { click } = open(ACCEPT, { deps: { now: () => clock } });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    await screen.findByText("Confirming. Usually 20–60 s.");
    clock += 91_000;
    expect(
      await screen.findByText(
        "Taking longer than usual. Safe to close. We'll let you know.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      await screen.findByText(/taking longer than usual/),
    ).toBeInTheDocument();
  });

  it("dropped: not on chain after its validity ends, safe to retry (TX-4)", async () => {
    let clock = NOW;
    server.use(
      http.get(`${TEST_API}/api/positions/:name`, () => withEvents([])),
      http.get(`${TEST_API}/api/chain/txs/:hash`, () =>
        HttpResponse.json({}, { status: 404 }),
      ),
    );
    const { click } = open(ACCEPT, { deps: { now: () => clock } });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    await screen.findByText("Confirming. Usually 20–60 s.");
    // past the validity end (max 1 h without a builder bound) and the landing margin
    clock += 2 * 60 * 60_000;
    expect(
      await screen.findByText(
        "It didn't go through. Nothing changed. You can try again.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: TITLE })).toBeEnabled();
  });

  it("outcome unknown on 502: no second signature until the chain answers (TX-4)", async () => {
    server.use(
      http.post(`${TEST_API}/api/submit`, () =>
        HttpResponse.json(
          {
            error: {
              code: "submit_failed",
              message: "the chain could not be reached",
            },
          },
          { status: 502 },
        ),
      ),
      http.get(`${TEST_API}/api/chain/txs/:hash`, () =>
        HttpResponse.json({}, { status: 404 }),
      ),
    );
    const wallet = richWallet(4120, 0, {
      signTx: vi.fn(() => Promise.resolve("84a0a0f5f6")),
    });
    const { click } = open(ACCEPT, { wallet });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(
      await screen.findByText(/We couldn't confirm it was sent/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^(Borrow 496 tUSDC|Try again)$/ }),
    ).not.toBeInTheDocument();
    expect(wallet.signTx).toHaveBeenCalledOnce();
  });

  it("closing while the wallet is open abandons the flow: nothing is submitted (TX-3)", async () => {
    const submit = vi.fn();
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    let resolve: (v: string) => void = () => undefined;
    const wallet = richWallet(4120, 0, {
      signTx: () =>
        new Promise<string>((r) => {
          resolve = r;
        }),
    });
    const { click } = open(ACCEPT, { wallet });
    await click();
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(
      await screen.findByText(
        "Check your wallet. You'll see 2,419 ADA locked and 500 tUSDC coming to you.",
      ),
    ).toBeInTheDocument();
    // Only the running step trails "…"; finished and queued steps do not.
    expect(screen.getByText("Building your transaction")).toBeInTheDocument();
    expect(screen.getByText("Sending to Cardano")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop waiting" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => {
      resolve("84a0a0f5f6");
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("a confirmed action skips the review and goes straight to signing", async () => {
    indexedAfter(0);
    const { click } = open(
      { kind: "repay", position: loan },
      { confirmed: true },
    );
    await click();
    expect(await screen.findByText(/^Repaid\./)).toBeInTheDocument();
  });
});

describe("toasts and reloads", () => {
  const live = (o: Partial<Tracked> = {}): Tracked => ({
    txHash: "f".repeat(64),
    kind: "repay",
    name: loan.id,
    title: "Repay 620 tUSDC",
    doneText: "Repaid.",
    submittedAt: NOW,
    deadline: NOW + 3_600_000,
    status: "confirming",
    dismissed: false,
    ...o,
  });

  it("a reload mid-flight resumes tracking and shows the toast (TX-5)", async () => {
    trackedStore.save(sessionStorage, [live()]);
    open(ACCEPT);
    expect(
      await screen.findByText("Repay 620 tUSDC: sent. Usually 20–60 s."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/sent\. Usually/)).not.toBeInTheDocument();
  });

  it("a resumed transaction that gets indexed turns into the done toast", async () => {
    trackedStore.save(sessionStorage, [live({ txHash: MOCK_TX_HASH })]);
    server.use(
      http.get(`${TEST_API}/api/positions/:name`, () =>
        HttpResponse.json(
          wire({
            ...loan,
            events: [
              ...eventsOf(loan),
              {
                type: "repaid",
                txHash: MOCK_TX_HASH,
                time: 0,
                cycle: 0,
                detail: {},
              },
            ],
          }),
        ),
      ),
    );
    open(ACCEPT);
    expect(await screen.findByText("Repaid.")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        JSON.parse(sessionStorage.getItem("yieldloan.tracked") ?? "[]"),
      ).toEqual([]);
    });
  });
});

describe("deadlineFor (TX-4: when an unseen transaction counts as dropped)", () => {
  const config = configSchema.parse(configFixture);
  it("uses the built transaction's validity end, plus a landing margin", () => {
    expect(deadlineFor(config, 0, 1_000)).toBe(1_000 + 180_000);
  });
  it("without one, the longest validity the protocol allows", () => {
    expect(deadlineFor(config, 5, null)).toBe(
      5 + config.settings.maxValidityMs + 180_000,
    );
  });
});
