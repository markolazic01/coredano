// What the user sees in the transaction sheet for each wallet and chain failure (wallet lab,
// src/test/browserWalletLab.ts through the real CIP-30 adapter). Each case: a plain message that
// says what happened and what to do, no spinner left, nothing submitted, and the next step works.
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { offerRow } from "../test/views";
import { labModule, labWallet, type LabConfig } from "../test/browserWalletLab";
import type { TxAction } from "../lib/tx/summary";
import { cip30Adapters } from "../lib/wallet/cip30";
import type { ConnectedWallet } from "../lib/wallet/types";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { renderInTx, richWallet } from "../test/render";
import { useTx } from "./txContext";
import { useWallet } from "./wallet";
import { SIGN_TIMEOUT_MS } from "../lib/tx/flow";
import { act, fireEvent } from "@testing-library/react";

setupMockServer();

const ACCEPT: TxAction = { kind: "take", offer: offerRow("book-safe") };
const TITLE = "Borrow 500 tUSDC";

function Start() {
  const { start } = useTx();
  const { disconnect } = useWallet();
  return (
    <>
      <button type="button" onClick={disconnect}>
        Disconnect
      </button>
      <button
        type="button"
        onClick={() => {
          start(ACCEPT, { confirmed: false });
        }}
      >
        Start
      </button>
    </>
  );
}

/** A rich test wallet whose account checks and signing go through a lab CIP-30 wallet. */
async function labbed(init: Partial<LabConfig> = {}) {
  const lab = labWallet({ address: richWallet(1).address, ...init });
  const [adapter] = await cip30Adapters(
    "preprod",
    labModule({ lab: lab.wallet }),
  );
  if (!adapter) throw new Error("no lab adapter");
  const cip30 = await adapter.connect();
  const wallet = richWallet(4120, 0, { signTx: cip30.signTx });
  if (cip30.check) wallet.check = cip30.check;
  return { lab, wallet };
}

async function run(wallet: ConnectedWallet) {
  const submit = vi.fn(() => HttpResponse.json({ txHash: "ab".repeat(32) }));
  server.use(http.post(`${TEST_API}/api/submit`, submit));
  renderInTx(<Start />, { wallet });
  await userEvent.click(await screen.findByRole("button", { name: "Start" }));
  await userEvent.click(await screen.findByRole("button", { name: TITLE }));
  return submit;
}

/** The text shows at least once (the sheet repeats an error in its details). */
const seen = async (re: RegExp) => {
  expect((await screen.findAllByText(re)).length).toBeGreaterThan(0);
};

const noSpinner = () =>
  waitFor(() => {
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

describe("wallet lab in the sheet: signing (WAL-LAB-5)", () => {
  it("the wallet fails to sign: says so, Try again signs again", async () => {
    const { lab, wallet } = await labbed({ sign: "error" });
    const submit = await run(wallet);
    await seen(/The wallet could not sign/);
    expect(submit).not.toHaveBeenCalled();
    await noSpinner();
    lab.set({ sign: "approve" });
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(submit).toHaveBeenCalledOnce();
    });
  });

  it("the account switches while the wallet asks to sign: back to the review, blocked with what to do (WAL-LAB-5)", async () => {
    const { lab, wallet } = await labbed({ sign: "account-changed" });
    const switching = {
      ...wallet,
      signTx: (tx: string) => {
        lab.set({ address: "addr_test1other" });
        return wallet.signTx(tx);
      },
    };
    const submit = await run(switching);
    await seen(/Wallet switched account\. Reconnect\./);
    expect(submit).not.toHaveBeenCalled();
    // retrying cannot work with the old account: nothing offers it
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: TITLE })).toBeDisabled();
    await noSpinner();
  });

  it("the wallet locks while asking to sign: back to the review, blocked: unlock (WAL-LAB-5)", async () => {
    const { lab, wallet } = await labbed();
    const locking = {
      ...wallet,
      signTx: (tx: string) => {
        lab.set({ locked: true });
        return wallet.signTx(tx);
      },
    };
    const submit = await run(locking);
    await seen(/Unlock your wallet to continue\./);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: TITLE })).toBeDisabled();
    await noSpinner();
  });
});

describe("wallet lab in the sheet: the wallet changed since connecting (WAL-LAB-6)", () => {
  it("account switched: says to reconnect, no Try again that would fail", async () => {
    const { lab, wallet } = await labbed();
    lab.set({ address: "addr_test1other" });
    const submit = await run(wallet);
    await seen(/switched account/);
    expect(submit).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Try again" }),
      ).not.toBeInTheDocument();
    });
  });

  it("network changed: blocked with what to do; signs once it is back (WAL-2)", async () => {
    const { lab, wallet } = await labbed();
    lab.set({ networkId: 1 });
    const submit = vi.fn(() => HttpResponse.json({ txHash: "ab".repeat(32) }));
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    renderInTx(<Start />, { wallet });
    await userEvent.click(await screen.findByRole("button", { name: "Start" }));
    await seen(/Wallet on another network\. Switch it\./);
    expect(screen.getByRole("button", { name: TITLE })).toBeDisabled();
    lab.set({ networkId: 0 });
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: TITLE })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: TITLE }));
    await waitFor(() => {
      expect(submit).toHaveBeenCalledOnce();
    });
  });

  it("network changed between review and signing: back to the review, blocked (WAL-LAB-6)", async () => {
    const { lab, wallet } = await labbed();
    const submit = vi.fn(() => HttpResponse.json({ txHash: "ab".repeat(32) }));
    server.use(http.post(`${TEST_API}/api/submit`, submit));
    renderInTx(<Start />, { wallet });
    await userEvent.click(await screen.findByRole("button", { name: "Start" }));
    const sign = await screen.findByRole("button", { name: TITLE });
    await waitFor(() => {
      expect(sign).toBeEnabled();
    });
    lab.set({ networkId: 1 });
    await userEvent.click(sign);
    await seen(/Wallet on another network\. Switch it\./);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: TITLE })).toBeDisabled();
  });

  it("wallet locked: says to unlock, nothing sent", async () => {
    const { lab, wallet } = await labbed();
    lab.set({ locked: true });
    const submit = await run(wallet);
    await seen(/Unlock/);
    expect(submit).not.toHaveBeenCalled();
    await noSpinner();
  });

  it("no collateral coin: says what to set aside", async () => {
    const wallet = richWallet(4120, 0, {
      getCollateral: () => Promise.resolve(undefined),
    });
    const submit = await run(wallet);
    await seen(/set aside as collateral/);
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("wallet lab in the sheet: the chain says no (WAL-LAB-7)", () => {
  it("submit rejected because an input is already spent: the offer was taken", async () => {
    server.use(
      http.post(`${TEST_API}/api/submit`, () =>
        HttpResponse.json(
          {
            error: {
              code: "submit_rejected",
              message: "BadInputsUTxO: already spent",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderInTx(<Start />, { wallet: richWallet(4120) });
    await userEvent.click(await screen.findByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: TITLE }));
    expect(
      await screen.findByText("Someone else took this offer."),
    ).toBeVisible();
    await noSpinner();
  });

  const rejected = (message: string) => {
    server.use(
      http.post(`${TEST_API}/api/submit`, () =>
        HttpResponse.json(
          { error: { code: "submit_rejected", message } },
          { status: 400 },
        ),
      ),
    );
  };

  for (const [ledger, plain] of [
    [
      "ApplyTxError [ShelleyInAlonzoUtxowPredFailure (UtxoFailure (OutsideValidityIntervalUTxO (ValidityInterval {invalidBefore = SNothing, invalidHereafter = SJust (SlotNo 9)}) (SlotNo 12)))]",
      /time window passed\. Try again\./,
    ],
    [
      "ApplyTxError [ValueNotConservedUTxO (MaryValue (Coin 1)) (MaryValue (Coin 2))]",
      /doesn't hold enough/,
    ],
  ] as const)
    it(`submit rejected by the ledger is said plainly, not as ledger text: ${ledger.slice(0, 40)}… (ERR-1)`, async () => {
      rejected(ledger);
      renderInTx(<Start />, { wallet: richWallet(4120) });
      await userEvent.click(
        await screen.findByRole("button", { name: "Start" }),
      );
      await userEvent.click(await screen.findByRole("button", { name: TITLE }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(plain);
      // the ledger text stays behind "details" only
      const said = Array.from(alert.querySelectorAll("p"))
        .map((el) => el.textContent)
        .join(" ");
      expect(said).not.toMatch(/ApplyTxError/);
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
      await noSpinner();
    });
});

describe("wallet lab in the sheet: interrupted (WAL-LAB-8)", () => {
  it("a wallet that never answers the sign prompt: after the timeout, says nothing was sent, Try again (TX-3)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { lab, wallet } = await labbed({ sign: "hang" });
      const submit = await run(wallet);
      await screen.findByText(/Check your wallet/);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_TIMEOUT_MS + 1_000);
      });
      await seen(/did not answer\. Nothing was sent/);
      expect(submit).not.toHaveBeenCalled();
      lab.set({ sign: "approve" });
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  // spec/v1.md is silent on a disconnect mid-sign: today the signature the user still gave is
  // submitted and tracked. This pins what must hold either way: sent at most once, never stuck.
  it("disconnecting while the wallet asks to sign: at most one submit, the sheet moves on", async () => {
    let approve: (signed: string) => void = () => undefined;
    const wallet = richWallet(4120, 0, {
      signTx: () =>
        new Promise<string>((r) => {
          approve = r;
        }),
    });
    const submit = await run(wallet);
    await screen.findByText(/Check your wallet/);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    approve("84a0a0f5f6");
    await seen(/Confirming|Connect wallet/);
    expect(submit.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
