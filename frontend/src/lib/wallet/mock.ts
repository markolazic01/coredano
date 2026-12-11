// A stand-in wallet for `just dev-mock`: the whole borrow/lend flow runs
// against the MSW API without an extension. Never in a real build.
import type { UTxO } from "@meshsdk/common";
import { MOCK_ADDRESS } from "../api/mocks/fixtures";
import type { ConnectedWallet, WalletAdapter } from "./types";

/** One pure-ADA UTxO of `ada` (also the collateral) and `tusdc` in a token UTxO. */
export function mockWallet(
  principalUnit: string,
  ada = 4_120,
  tusdc = 2_000,
  signDelayMs = 2_500,
): ConnectedWallet {
  const pure: UTxO = {
    input: { txHash: "aa".repeat(32), outputIndex: 0 },
    output: {
      address: MOCK_ADDRESS,
      amount: [{ unit: "lovelace", quantity: String(ada * 1_000_000) }],
    },
  };
  const token: UTxO = {
    input: { txHash: "bb".repeat(32), outputIndex: 0 },
    output: {
      address: MOCK_ADDRESS,
      amount: [
        { unit: "lovelace", quantity: "1500000" },
        { unit: principalUnit, quantity: String(tusdc * 1_000_000) },
      ],
    },
  };
  return {
    id: "mock",
    name: "Mock wallet",
    kind: "demo",
    address: MOCK_ADDRESS,
    stakeAddress: "stake_test1upmockwallet",
    getUtxos: () => Promise.resolve([pure, token]),
    getCollateral: () => Promise.resolve(pure),
    // A pause, as if the user were reading the wallet's prompt.
    signTx: (tx) =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve(`${tx}00`);
        }, signDelayMs);
      }),
  };
}

export function mockAdapters(principalUnit: string): WalletAdapter[] {
  return [
    {
      id: "mock",
      name: "Mock wallet",
      kind: "demo",
      isEnabled: () => Promise.resolve(true),
      connect: () => Promise.resolve(mockWallet(principalUnit)),
    },
  ];
}
