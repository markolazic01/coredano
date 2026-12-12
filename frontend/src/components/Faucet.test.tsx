// Test funds: the header chip and sheet, the inline nudges on Lend and Borrow, and the
// useFaucet hook behind them (README, Test funds).
import {
  act,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DepsProvider } from "../app/deps";
import { RefreshProvider } from "../app/refresh";
import { useFaucet } from "../app/useFaucet";
import { WalletProvider } from "../app/wallet";
import { MOCK_ADDRESS, MOCK_TX_HASH } from "../lib/api/mocks/fixtures";
import { faucetStatusFixture } from "../lib/api/mocks/handlers";
import { server, setupMockServer, TEST_API } from "../test/msw";
import {
  fakeWallet,
  NOW,
  renderApp,
  richWallet,
  testDeps,
} from "../test/render";

setupMockServer();

const FAUCET_URL = "https://docs.cardano.org/cardano-testnets/tools/faucet";
const preprodStatus = () => ({
  ...faucetStatusFixture(),
  network: "preprod",
  cooldownSeconds: 21_600,
  ada: {
    amount: "0",
    available: false,
    nextClaimAt: null,
    externalUrl: FAUCET_URL,
  },
});
const statusIs = (body: object) => {
  server.use(http.get(`${TEST_API}/api/faucet`, () => HttpResponse.json(body)));
};

const openSheet = async () => {
  await userEvent.click(
    await screen.findByRole("button", { name: "Test funds on Devnet" }),
  );
  return screen.findByRole("dialog", { name: "Test funds" });
};
const rowOf = (sheet: HTMLElement, ticker: string) => {
  const row = within(sheet)
    .getAllByRole("listitem")
    .find((li) => li.querySelector(".faucet-name")?.textContent === ticker);
  if (!row) throw new Error(`no ${ticker} row`);
  return row;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FaucetChip and FaucetSheet", () => {
  it("passes: a quiet chip on the devnet opens two rows with their amounts", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const sheet = await openSheet();
    expect(sheet).toHaveTextContent("Free tokens for testing. No real value.");
    expect(within(sheet).getByText("Devnet")).toBeInTheDocument();
    expect(rowOf(sheet, "tUSDC")).toHaveTextContent("tUSDC500 per request");
    expect(rowOf(sheet, "tADA")).toHaveTextContent("tADA1,000 per request");
    expect(rowOf(sheet, "tUSDC")).toHaveAttribute("data-tile", "USDC");
  });

  it("the chip shows it is open; Esc closes the popover and returns focus to the chip", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    await openSheet();
    const chip = screen.getByRole("button", { name: "Test funds on Devnet" });
    expect(chip).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: "Test funds" }),
    ).not.toBeInTheDocument();
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(chip).toHaveFocus();
  });

  it("a click outside closes the popover; the chip toggles it", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    await openSheet();
    await userEvent.click(document.body);
    expect(
      screen.queryByRole("dialog", { name: "Test funds" }),
    ).not.toBeInTheDocument();
    await openSheet();
    await userEvent.click(
      screen.getByRole("button", { name: "Test funds on Devnet" }),
    );
    expect(
      screen.queryByRole("dialog", { name: "Test funds" }),
    ).not.toBeInTheDocument();
  });

  it("fails: no chip without a wallet, or where the backend has no faucet (mainnet)", async () => {
    renderApp("/portfolio");
    await screen.findAllByRole("button", { name: "Connect wallet" });
    expect(
      screen.queryByRole("button", { name: /^Test funds on/ }),
    ).not.toBeInTheDocument();
  });

  it("fails: no chip when the faucet is disabled and there is no external link", async () => {
    statusIs({ ...faucetStatusFixture(), enabled: false });
    renderApp("/portfolio", { wallet: fakeWallet() });
    await screen.findByRole("button", { name: /^Wallet Test wallet/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(
      screen.queryByRole("button", { name: /^Test funds on/ }),
    ).not.toBeInTheDocument();
  });

  it("the wallet menu offers the same sheet", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    await userEvent.click(
      await screen.findByRole("button", { name: /^Wallet Test wallet/ }),
    );
    const menu = screen.getByRole("group", { name: "Wallet" });
    await userEvent.click(
      await within(menu).findByRole("button", { name: "Test funds" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Test funds" }),
    ).toBeInTheDocument();
  });

  it("Get sends and says Sent", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    const row = rowOf(await openSheet(), "tUSDC");
    await userEvent.click(within(row).getByRole("button", { name: "Get" }));
    expect(await within(row).findByText(/Sent ✓/)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Get" })).toBeDisabled();
  });

  it("while sending, the button waits and the line says so", async () => {
    server.use(
      http.post(`${TEST_API}/api/faucet`, async () => {
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    const row = rowOf(await openSheet(), "tUSDC");
    await userEvent.click(within(row).getByRole("button", { name: "Get" }));
    expect(
      await within(row).findByText("Sending to your wallet…"),
    ).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Get" })).toBeDisabled();
  });

  it("an error stays on its row and Get becomes Retry", async () => {
    server.use(
      http.post(`${TEST_API}/api/faucet`, () =>
        HttpResponse.json(
          {
            error: {
              code: "faucet_empty",
              message: "the faucet has run out of funds",
            },
          },
          { status: 503 },
        ),
      ),
    );
    renderApp("/portfolio", { wallet: fakeWallet() });
    const row = rowOf(await openSheet(), "tADA");
    await userEvent.click(within(row).getByRole("button", { name: "Get" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "the faucet has run out of funds",
    );
    expect(within(row).getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("cooling down shows the time left, its button disabled", async () => {
    statusIs(faucetStatusFixture(NOW + 5 * 3_600_000 + 12 * 60_000, null));
    renderApp("/portfolio", { wallet: fakeWallet() });
    const row = rowOf(await openSheet(), "tUSDC");
    expect(row).toHaveTextContent("Cooling down · 5h 12m");
    expect(within(row).getByRole("button", { name: "Get" })).toBeDisabled();
  });

  it("preprod tADA: one click copies the address and opens the official faucet", async () => {
    statusIs(preprodStatus());
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    renderApp("/portfolio", { wallet: fakeWallet() });
    const row = rowOf(await openSheet(), "tADA");
    await user.click(
      within(row).getByRole("button", {
        name: "Copy address & open faucet ↗",
      }),
    );
    expect(open).toHaveBeenCalledWith(
      FAUCET_URL,
      "_blank",
      "noopener,noreferrer",
    );
    expect(write).toHaveBeenCalledWith(MOCK_ADDRESS);
    expect(
      await within(row).findByText("Address copied ✓"),
    ).toBeInTheDocument();
  });

  it("an empty faucet row says so", async () => {
    statusIs({
      ...preprodStatus(),
      usdc: { ...faucetStatusFixture().usdc, available: false },
    });
    renderApp("/portfolio", { wallet: fakeWallet() });
    expect(rowOf(await openSheet(), "tUSDC")).toHaveTextContent(
      "Empty for now",
    );
  });
});

describe("FaucetNudge", () => {
  it("Lend: above the tUSDC balance, the error line offers 500 test tUSDC", async () => {
    renderApp("/lend", { wallet: richWallet(100, 0) });
    const nudge = await screen.findByRole("button", {
      name: "Get 500 test tUSDC",
    });
    await userEvent.click(nudge);
    expect(await screen.findByText(/Sent ✓/)).toBeInTheDocument();
  });

  it("Lend: no nudge while the amount fits the balance", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await screen.findByRole("button", { name: /Post offer/ });
    expect(
      screen.queryByRole("button", { name: /test tUSDC/ }),
    ).not.toBeInTheDocument();
  });

  it("Borrow: a wallet that cannot cover the collateral is offered test ADA", async () => {
    renderApp("/", { wallet: richWallet(100) });
    expect(
      await screen.findByText("Not enough ADA for these offers."),
    ).toBeInTheDocument();
    expect(
      (await screen.findAllByRole("button", { name: "Get 1,000 test tADA" }))
        .length,
    ).toBeGreaterThan(0);
  });

  it("Borrow on preprod: the nudge opens the official faucet", async () => {
    statusIs(preprodStatus());
    renderApp("/", { wallet: richWallet(100) });
    expect(
      (await screen.findAllByRole("button", { name: "Get test ADA ↗" })).length,
    ).toBeGreaterThan(0);
  });
});

describe("useFaucet", () => {
  const wrapper = (wallet: ReturnType<typeof fakeWallet> | null) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <DepsProvider deps={testDeps()}>
          <RefreshProvider>
            <WalletProvider initial={wallet}>{children}</WalletProvider>
          </RefreshProvider>
        </DepsProvider>
      );
    };

  it("claims, then reports the transaction", async () => {
    const { result } = renderHook(() => useFaucet(), {
      wrapper: wrapper(fakeWallet()),
    });
    await waitFor(() => {
      expect(result.current.shown).toBe(true);
    });
    expect(result.current.row("ada")).toEqual({
      kind: "get",
      amount: 1_000_000_000n,
    });
    act(() => {
      result.current.claim("ada");
    });
    expect(result.current.row("ada").kind).toBe("sending");
    await waitFor(() => {
      expect(result.current.row("ada")).toEqual({
        kind: "sent",
        amount: 1_000_000_000n,
        txHash: MOCK_TX_HASH,
      });
    });
  });

  it("a second claim the backend refuses becomes an error, then the status cools down", async () => {
    const { result } = renderHook(() => useFaucet(), {
      wrapper: wrapper(fakeWallet()),
    });
    await waitFor(() => {
      expect(result.current.shown).toBe(true);
    });
    statusIs(faucetStatusFixture(NOW + 60_000));
    server.use(
      http.post(`${TEST_API}/api/faucet`, () =>
        HttpResponse.json(
          { error: { code: "rate_limited", message: "already claimed" } },
          { status: 429 },
        ),
      ),
    );
    act(() => {
      result.current.claim("usdc");
    });
    await waitFor(() => {
      expect(result.current.row("usdc")).toMatchObject({
        kind: "cooling",
        until: NOW + 60_000,
      });
    });
  });

  it("without a wallet: nothing shown, claim and openExternal do nothing", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { result } = renderHook(() => useFaucet(), {
      wrapper: wrapper(null),
    });
    expect(result.current.shown).toBe(false);
    expect(result.current.row("usdc")).toEqual({ kind: "unavailable" });
    result.current.claim("usdc");
    result.current.openExternal(FAUCET_URL);
    expect(open).not.toHaveBeenCalled();
  });
});
