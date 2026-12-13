import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WalletError, type WalletAdapter } from "../lib/wallet/types";
import { setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, renderApp, richWallet } from "../test/render";

setupMockServer();

const adapter = (
  connect: WalletAdapter["connect"],
  o: Partial<WalletAdapter> = {},
): WalletAdapter => ({
  id: "eternl",
  name: "Eternl",
  kind: "cip30",
  connect,
  ...o,
});
const openPicker = async () => {
  const [header] = await screen.findAllByRole("button", {
    name: "Connect wallet",
  });
  if (!header) throw new Error("no Connect button");
  await userEvent.click(header);
  return screen.findByRole("dialog", { name: "Connect a wallet" });
};

describe("wallet picker states", () => {
  it("discovering → listed → connected: the chip shows the balances", async () => {
    renderApp("/portfolio", {
      deps: {
        listWallets: () =>
          Promise.resolve([
            adapter(() => Promise.resolve(richWallet(4120, 25))),
          ]),
      },
    });
    await openPicker();
    await userEvent.click(
      await screen.findByRole("button", { name: "Eternl" }),
    );
    const chip = await screen.findByRole("button", {
      name: /^Wallet Test wallet/,
    });
    await waitFor(() => {
      expect(chip).toHaveTextContent("4,120 ADA·25 tUSDC");
    });
    expect(localStorage.getItem("yieldloan.wallet")).toBe("eternl");
  });

  it("says 'Looking for wallets…' while discovering", async () => {
    renderApp("/portfolio", {
      deps: { listWallets: () => new Promise(() => undefined) },
    });
    const d = await openPicker();
    expect(within(d).getByRole("status")).toHaveTextContent(
      "Looking for wallets…",
    );
  });

  it("none installed (preprod) and none configured (devnet) are different sentences", async () => {
    const view = renderApp("/portfolio", {
      deps: {
        env: { network: "preprod", backendUrl: TEST_API, apiMocks: false },
      },
    });
    expect(await openPicker()).toHaveTextContent(
      /No wallet found\. Install Eternl, Lace or Vespr/,
    );
    view.unmount();
    renderApp("/portfolio");
    expect(await openPicker()).toHaveTextContent(/No demo wallets are set up/);
  });

  it("wallet support failing to load is an error with Retry, not 'none installed' (WAL-3)", async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error("chunk failed"))
      .mockResolvedValueOnce([adapter(() => Promise.resolve(fakeWallet()))]);
    renderApp("/portfolio", { deps: { listWallets: list } });
    const d = await openPicker();
    expect(
      await within(d).findByText(
        "Wallet support didn't load. This is not about your wallet.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(d).getByRole("button", { name: "Retry" }));
    expect(
      await within(d).findByRole("button", { name: "Eternl" }),
    ).toBeInTheDocument();
  });

  it("a refusal shows plainly; closing clears it (WAL-5)", async () => {
    renderApp("/portfolio", {
      deps: {
        listWallets: () =>
          Promise.resolve([
            adapter(() =>
              Promise.reject(
                new WalletError("refused", "Eternl did not connect."),
              ),
            ),
          ]),
      },
    });
    await openPicker();
    await userEvent.click(
      await screen.findByRole("button", { name: "Eternl" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Eternl did not connect.",
    );
    await userEvent.keyboard("{Escape}");
    // Closing is a state update: wait for it rather than racing it on a loaded machine.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await openPicker();
    await screen.findByRole("button", { name: "Eternl" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("while connecting, the buttons wait and say to check the wallet", async () => {
    renderApp("/portfolio", {
      deps: {
        listWallets: () =>
          Promise.resolve([adapter(() => new Promise(() => undefined))]),
      },
    });
    await openPicker();
    await userEvent.click(
      await screen.findByRole("button", { name: "Eternl" }),
    );
    expect(
      await screen.findByRole("button", { name: /check your wallet/ }),
    ).toBeDisabled();
  });

  it("reconnects silently after a reload when the wallet still trusts the site (TX-5)", async () => {
    localStorage.setItem("yieldloan.wallet", "eternl");
    renderApp("/portfolio", {
      deps: {
        listWallets: () =>
          Promise.resolve([
            adapter(() => Promise.resolve(fakeWallet()), {
              isEnabled: () => Promise.resolve(true),
            }),
          ]),
      },
    });
    expect(
      await screen.findByRole("button", { name: /^Wallet Test wallet/ }),
    ).toBeInTheDocument();
  });

  it("stays disconnected when the wallet no longer trusts the site", async () => {
    localStorage.setItem("yieldloan.wallet", "eternl");
    renderApp("/portfolio", {
      deps: {
        listWallets: () =>
          Promise.resolve([
            adapter(() => Promise.resolve(fakeWallet()), {
              isEnabled: () => Promise.resolve(false),
            }),
          ]),
      },
    });
    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: "Connect wallet" }),
      ).toHaveLength(2);
    });
  });
});

describe("wallet menu (WAL-5, WAL-6)", () => {
  it("opens a menu instead of disconnecting at once; Disconnect disconnects", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    await userEvent.click(
      await screen.findByRole("button", { name: /^Wallet Test wallet/ }),
    );
    const menu = screen.getByRole("group", { name: "Wallet" });
    expect(menu).toHaveTextContent("Test wallet");
    await userEvent.click(
      within(menu).getByRole("button", { name: "Disconnect" }),
    );
    expect(
      (await screen.findAllByRole("button", { name: "Connect wallet" })).length,
    ).toBeGreaterThan(0);
  });

  // Found by the monkey (demo/monkey, MONKEY_SEED=14 MONKEY_STEPS=76): a browser that denies the
  // clipboard made "Copy address" throw an uncaught rejection and show nothing.
  it("Copy address when the clipboard is denied: says so, no uncaught error", async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValue(
        new DOMException("Write permission denied.", "NotAllowedError"),
      );
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      renderApp("/portfolio", { wallet: fakeWallet() });
      await userEvent.click(
        await screen.findByRole("button", { name: /^Wallet Test wallet/ }),
      );
      const menu = screen.getByRole("group", { name: "Wallet" });
      await userEvent.click(
        within(menu).getByRole("button", { name: "Copy address" }),
      );
      expect(writeText).toHaveBeenCalled();
      expect(
        await within(menu).findByRole("button", { name: /^Couldn't copy/ }),
      ).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("repeats both balances, since a narrow chip shows ADA only", async () => {
    renderApp("/portfolio", { wallet: richWallet(4120, 250) });
    await userEvent.click(
      await screen.findByRole("button", { name: /^Wallet Test wallet/ }),
    );
    await waitFor(() => {
      const menu = screen.getByRole("group", { name: "Wallet" });
      // label/value rows, not one run-on line
      const rows = within(menu)
        .getAllByRole("definition")
        .map((d) => d.textContent);
      expect(rows).toEqual(["4,120", "250"]);
      expect(
        within(menu)
          .getAllByRole("term")
          .map((t) => t.textContent),
      ).toEqual(["ADA", "tUSDC"]);
    });
  });
});

describe("wallet issues after connect (WAL-1)", () => {
  it("an account switch shows a bar", async () => {
    const w = fakeWallet({
      check: () =>
        Promise.resolve({
          address: "addr_test1other",
          stakeAddress: undefined,
          networkOk: true,
        }),
    });
    renderApp("/portfolio", { wallet: w });
    expect(
      await screen.findByText(/Your wallet switched account/),
    ).toBeInTheDocument();
  });

  it("a locked wallet shows a bar with Check again", async () => {
    let locked = true;
    const w = fakeWallet({
      check: () =>
        locked
          ? Promise.reject(new Error("locked"))
          : Promise.resolve({
              address: fakeWallet().address,
              stakeAddress: undefined,
              networkOk: true,
            }),
    });
    renderApp("/portfolio", { wallet: w });
    expect(
      await screen.findByText(/Your wallet is locked/),
    ).toBeInTheDocument();
    locked = false;
    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => {
      expect(
        screen.queryByText(/Your wallet is locked/),
      ).not.toBeInTheDocument();
    });
  });
});

describe("wallet menu closes on a click outside (owner, 13 Dec)", () => {
  it("closes on an outside click, stays open on a click inside, and the chip still toggles", async () => {
    renderApp("/portfolio", { wallet: richWallet(4120, 250) });
    const chip = await screen.findByRole("button", {
      name: /^Wallet Test wallet/,
    });
    await userEvent.click(chip);
    const menu = screen.getByRole("group", { name: "Wallet" });
    await userEvent.click(within(menu).getByText("ADA"));
    expect(screen.getByRole("group", { name: "Wallet" })).toBeInTheDocument();
    await userEvent.click(document.body);
    expect(
      screen.queryByRole("group", { name: "Wallet" }),
    ).not.toBeInTheDocument();
    await userEvent.click(chip);
    expect(screen.getByRole("group", { name: "Wallet" })).toBeInTheDocument();
    await userEvent.click(chip);
    expect(
      screen.queryByRole("group", { name: "Wallet" }),
    ).not.toBeInTheDocument();
  });
});
