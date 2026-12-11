import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { loansFixture, MOCK_TX_HASH } from "../lib/api/mocks/fixtures";
import { loanViewSchema } from "../lib/api/schemas";
import { WalletError } from "../lib/wallet/types";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, renderWithProviders } from "../test/render";
import { useStartTx } from "./tx";

setupMockServer();

const loan = loanViewSchema.parse(loansFixture.asBorrower[1]);

function RepayButton() {
  const start = useStartTx();
  return (
    <button
      type="button"
      onClick={() => {
        start({ kind: "repay", loan });
      }}
    >
      Repay
    </button>
  );
}

describe("signing flow", () => {
  it("shows what the transaction does before signing", async () => {
    const wallet = fakeWallet();
    renderWithProviders(<RepayButton />, { wallet });
    await userEvent.click(screen.getByRole("button", { name: "Repay" }));
    const dialog = await screen.findByRole("dialog", { name: "Repay" });
    expect(dialog).toHaveTextContent("You pay");
    expect(dialog).toHaveTextContent("You get back2,500 ADA");
    expect(wallet.signTx).not.toHaveBeenCalled();
  });

  it("signs, submits, shows a pending toast, then confirms", async () => {
    const wallet = fakeWallet();
    let indexed = false;
    server.use(
      http.get(`${TEST_API}/api/positions/:name`, () => {
        const events = indexed
          ? [
              {
                type: "repaid",
                txHash: MOCK_TX_HASH,
                time: "2026-12-11T12:00:00Z",
              },
            ]
          : [];
        indexed = true;
        return HttpResponse.json({ ...loansFixture.asBorrower[1], events });
      }),
    );
    renderWithProviders(<RepayButton />, { wallet });
    await userEvent.click(screen.getByRole("button", { name: "Repay" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Sign in wallet" }),
    );
    expect(wallet.signTx).toHaveBeenCalledOnce();
    expect(await screen.findByText(/Done\./)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open with a plain error when the user declines", async () => {
    const submit = vi.fn();
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    const wallet = fakeWallet({
      signTx: () =>
        Promise.reject(
          new WalletError("sign-declined", "You declined to sign."),
        ),
    });
    renderWithProviders(<RepayButton />, { wallet });
    await userEvent.click(screen.getByRole("button", { name: "Repay" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Sign in wallet" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You declined to sign.",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it("cannot sign without a wallet", async () => {
    renderWithProviders(<RepayButton />);
    await userEvent.click(screen.getByRole("button", { name: "Repay" }));
    expect(
      await screen.findByText("Connect a wallet first."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign in wallet" }),
    ).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
