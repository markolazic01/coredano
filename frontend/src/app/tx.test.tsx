import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import {
  loansFixture,
  MOCK_TX_HASH,
  offersFixture,
} from "../lib/api/mocks/fixtures";
import { loanViewSchema, offerViewSchema } from "../lib/api/schemas";
import { mockTxBuilders } from "../lib/tx/builders";
import { trackedStore, type Tracked } from "../lib/tx/machine";
import type { TxAction } from "../lib/tx/summary";
import { WalletError, type ConnectedWallet } from "../lib/wallet/types";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { NOW, renderInTx, richWallet } from "../test/render";
import type { AppDeps } from "./deps";
import { useTx } from "./tx";

setupMockServer();

const offer = offerViewSchema.parse(offersFixture[0]);
const loan = loanViewSchema.parse(loansFixture.asBorrower[1]);
const ACCEPT: TxAction = { kind: "acceptOffer", offer };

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
      const events =
        calls > n
          ? [
              {
                type: "accepted",
                txHash: MOCK_TX_HASH,
                time: "2026-12-11T12:00:00Z",
              },
            ]
          : [];
      return HttpResponse.json({ ...offersFixture[0], events });
    }),
  );
};

describe("the sheet: review", () => {
  it("shows before → after, the dates, the no-liquidation line, and signs nothing yet", async () => {
    const wallet = richWallet(4120);
    const { click } = open(ACCEPT, { wallet });
    await click();
    const dialog = await screen.findByRole("dialog", {
      name: "Borrow 496 tUSDC",
    });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("4,120 → 2,120");
    });
    expect(dialog).toHaveTextContent("0 → 496");
    expect(dialog).toHaveTextContent(
      "Lock 2,000 ADA. It stays staked; its rewards pay your lender. Nobody can sell it.",
    );
    expect(dialog).toHaveTextContent(/Repay exactly 496 tUSDC (on|between) \d/);
    expect(dialog).toHaveTextContent("No liquidation, ever.");
    expect(
      within(dialog).getByRole("button", { name: "Borrow 496 tUSDC" }),
    ).toBeEnabled();
    expect(wallet.signTx).not.toHaveBeenCalled();
  });

  it("the what-if slider says when the ADA is worth less than the debt", async () => {
    const { click } = open(ACCEPT);
    await click();
    await userEvent.click(await screen.findByText("What if ADA drops?"));
    const slider = screen.getByRole("slider", { name: "ADA price" });
    expect(screen.getByText(/gets back ADA worth/)).toBeInTheDocument();
    // jsdom: set the value and fire change
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(slider, "0.1");
      slider.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(screen.getByText(/is worth less than the debt/)).toBeInTheDocument();
  });

  it("without a wallet: a Connect button inside the sheet opens the picker (TX-6)", async () => {
    const { click } = open(ACCEPT, { wallet: null });
    await click();
    const dialog = await screen.findByRole("dialog", {
      name: "Borrow 496 tUSDC",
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
        HttpResponse.json({ offers: [] }),
      ),
    );
    const { click } = open(ACCEPT);
    await click();
    expect(await screen.findByText("Taken a moment ago.")).toBeInTheDocument();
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
  it("is done only once indexed: success copy, See loan, Add to calendar", async () => {
    indexedAfter(2);
    const wallet = richWallet(4120);
    const { click } = open(ACCEPT, { wallet });
    await click();
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
    expect(
      await screen.findByText("Confirming. Usually 20–60 s."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Done! 496 tUSDC is in your wallet."),
    ).toBeInTheDocument();
    expect(wallet.signTx).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Add to calendar" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "See loan" }));
    expect(await screen.findByText("Portfolio page")).toBeInTheDocument();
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
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
    expect(
      await screen.findByText("You declined in your wallet. Nothing was sent."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it("race: someone filled this offer first (FORM-1)", async () => {
    const builders = {
      ...mockTxBuilders(),
      acceptOffer: () => Promise.reject(new Error("BadInputsUTxO: offer gone")),
    };
    const { click } = open(ACCEPT, { deps: { builders } });
    await click();
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
    expect(
      await screen.findByText("Someone filled this offer first. Pick another."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
  });

  it("a build error is shown plainly with details and a retry (ERR-1)", async () => {
    const builders = {
      ...mockTxBuilders(),
      acceptOffer: () => Promise.reject(new Error("UTxO Balance Insufficient")),
    };
    const { click } = open(ACCEPT, { deps: { builders } });
    await click();
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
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
      http.get(`${TEST_API}/api/positions/:name`, () =>
        HttpResponse.json({ ...offersFixture[0], events: [] }),
      ),
    );
    const { click } = open(ACCEPT, { deps: { now: () => clock } });
    await click();
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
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
      http.get(`${TEST_API}/api/positions/:name`, () =>
        HttpResponse.json({ ...offersFixture[0], events: [] }),
      ),
      http.get(`${TEST_API}/api/chain/txs/:hash`, () =>
        HttpResponse.json({}, { status: 404 }),
      ),
    );
    const { click } = open(ACCEPT, { deps: { now: () => clock } });
    await click();
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
    await screen.findByText("Confirming. Usually 20–60 s.");
    clock += 60 * 60_000;
    expect(
      await screen.findByText(
        "It didn't go through. Nothing changed. You can try again.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    ).toBeEnabled();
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
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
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
    await userEvent.click(
      await screen.findByRole("button", { name: "Borrow 496 tUSDC" }),
    );
    expect(
      await screen.findByText(
        "Check your wallet. You'll see 2,000 ADA locked.",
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

  it("the inline cancel confirm skips the review and goes straight to signing", async () => {
    indexedAfter(0);
    const { click } = open({ kind: "cancelOffer", offer }, { confirmed: true });
    await click();
    expect(
      await screen.findByText(
        "Offer withdrawn. 496 tUSDC is back in your wallet.",
      ),
    ).toBeInTheDocument();
  });
});

describe("toasts and reloads", () => {
  const live = (o: Partial<Tracked> = {}): Tracked => ({
    txHash: "f".repeat(64),
    kind: "repay",
    name: loan.name,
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
        HttpResponse.json({
          ...loansFixture.asBorrower[1],
          events: [
            {
              type: "repaid",
              txHash: MOCK_TX_HASH,
              time: "2026-12-11T12:00:00Z",
            },
          ],
        }),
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
