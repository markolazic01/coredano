import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { WalletError, type WalletAdapter } from "../lib/wallet/types";
import { fakeWallet, renderApp } from "../test/render";

const adapter = (connect: WalletAdapter["connect"]): WalletAdapter => ({
  id: "eternl",
  name: "Eternl",
  kind: "cip30",
  connect,
});

describe("WalletButton", () => {
  it("connects a wallet and shows its address", async () => {
    renderApp("/earn", {
      deps: {
        listWallets: () =>
          Promise.resolve([adapter(() => Promise.resolve(fakeWallet()))]),
      },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Connect wallet" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Eternl" }),
    );
    expect(
      await screen.findByRole("button", { name: /Test wallet/ }),
    ).toBeInTheDocument();
  });

  it("says so when no wallet is installed", async () => {
    renderApp("/earn");
    await userEvent.click(
      screen.getByRole("button", { name: "Connect wallet" }),
    );
    expect(await screen.findByText(/No wallet found/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a plain error when the wallet refuses", async () => {
    renderApp("/earn", {
      deps: {
        listWallets: () =>
          Promise.resolve([
            adapter(() =>
              Promise.reject(
                new WalletError("wrong-network", "Switch Eternl to preprod."),
              ),
            ),
          ]),
      },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Connect wallet" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Eternl" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Switch Eternl to preprod.",
    );
  });

  it("disconnects", async () => {
    renderApp("/earn", { wallet: fakeWallet() });
    await userEvent.click(screen.getByRole("button", { name: /Test wallet/ }));
    expect(
      screen.getByRole("button", { name: "Connect wallet" }),
    ).toBeInTheDocument();
  });
});
