// FUNDS-1: the sheet never lets a short wallet sign, names each short asset, and shows the gap.
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { offerRow, view } from "../test/views";
import type { TxAction } from "../lib/tx/summary";
import type { ConnectedWallet } from "../lib/wallet/types";
import { setupMockServer } from "../test/msw";
import { renderInTx, richWallet } from "../test/render";
import { useTx } from "./txContext";

setupMockServer();

const ADA = 1_000_000n;

function Start({ action }: { action: TxAction }) {
  const { start } = useTx();
  return (
    <button
      type="button"
      onClick={() => {
        start(action);
      }}
    >
      Start
    </button>
  );
}

async function review(action: TxAction, wallet: ConnectedWallet) {
  renderInTx(<Start action={action} />, { wallet });
  await userEvent.click(await screen.findByRole("button", { name: "Start" }));
  const dialog = await screen.findByRole("dialog");
  // the sign button follows the line that says why it is off
  const why = await within(dialog).findByTestId("sign-blocked");
  const sign = why.nextElementSibling;
  return { dialog, sign, why };
}

describe("FUNDS-1: the review sheet when the wallet is short", () => {
  it("FUNDS-1: Borrow with 86 ADA: the button is off, says why, and the ADA tile shows the gap", async () => {
    const offer = offerRow("book-safe");
    const { dialog, sign } = await review(
      { kind: "take", offer },
      richWallet(86),
    );
    expect(
      await within(dialog).findByText(
        "Not enough ADA: needs 2,422, you have 86",
      ),
    ).toBeInTheDocument();
    expect(sign).toBeDisabled();
    const tile = within(dialog).getByTestId("tile-ada");
    expect(tile).toHaveClass("txs-tile--short");
    expect(tile).toHaveTextContent("86 → −2,336");
    expect(tile).toHaveTextContent("needs 2,422 · short 2,336");
  });

  it("FUNDS-1: Repay with too little tUSDC is off and names tUSDC", async () => {
    const loan = view("borrower-window");
    const { dialog, sign } = await review(
      { kind: "repay", position: loan },
      richWallet(100, 10),
    );
    expect(
      await within(dialog).findByText(
        /^Not enough tUSDC: needs [\d,]+, you have 10$/,
      ),
    ).toBeInTheDocument();
    expect(sign).toBeDisabled();
    expect(within(dialog).getByTestId("tile-principal")).toHaveClass(
      "txs-tile--short",
    );
  });

  it("FUNDS-1: Post offer with too little tUSDC is off and names tUSDC", async () => {
    const { dialog, sign } = await review(
      {
        kind: "create",
        terms: {
          principalAmount: 500n * ADA,
          ratioBps: 15_000,
          minCollateralLovelace: 5n * ADA,
          termMs: 90 * 86_400_000,
          end: { kind: "payBack" },
          rewardsTo: null,
          proceedsTo: null,
        },
        expiresAt: Date.UTC(2027, 0, 1),
        pool: "pool1test",
      },
      richWallet(100, 20),
    );
    expect(
      await within(dialog).findByText(
        "Not enough tUSDC: needs 500, you have 20",
      ),
    ).toBeInTheDocument();
    expect(sign).toBeDisabled();
  });

  it("FUNDS-1: a fees-only action with ~0 ADA is off and names ADA", async () => {
    const { dialog, sign } = await review(
      { kind: "withdraw", position: view("lender-lent") },
      richWallet(0),
    );
    expect(
      await within(dialog).findByText("Not enough ADA: needs 1, you have 0"),
    ).toBeInTheDocument();
    expect(sign).toBeDisabled();
  });
});
