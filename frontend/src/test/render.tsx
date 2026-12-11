import type { UTxO } from "@meshsdk/common";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { vi } from "vitest";
import type { AppDeps } from "../app/deps";
import { DepsProvider } from "../app/deps";
import { routes } from "../app/routes";
import { WalletProvider } from "../app/wallet";
import { createApiClient } from "../lib/api/client";
import { MOCK_ADDRESS } from "../lib/api/mocks/fixtures";
import { mockTxBuilders } from "../lib/tx/builders";
import type { ConnectedWallet } from "../lib/wallet/types";
import { TEST_API } from "./msw";

export const NOW = Date.parse("2026-12-11T12:00:00Z");

const collateral: UTxO = {
  input: { txHash: "cc", outputIndex: 0 },
  output: {
    address: MOCK_ADDRESS,
    amount: [{ unit: "lovelace", quantity: "5000000" }],
  },
};

export function fakeWallet(
  overrides: Partial<ConnectedWallet> = {},
): ConnectedWallet {
  return {
    id: "fake",
    name: "Test wallet",
    kind: "demo",
    address: MOCK_ADDRESS,
    stakeAddress: "stake_test1upfake",
    getUtxos: () => Promise.resolve([collateral]),
    getCollateral: () => Promise.resolve(collateral),
    signTx: vi.fn((tx: string) => Promise.resolve(`${tx}00`)),
    ...overrides,
  };
}

export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    env: { network: "devnet", backendUrl: TEST_API, apiMocks: false },
    api: createApiClient(TEST_API),
    listWallets: () => Promise.resolve([]),
    builders: mockTxBuilders(),
    now: () => NOW,
    ...overrides,
  };
}

export function renderApp(
  path: string,
  opts: { deps?: Partial<AppDeps>; wallet?: ConnectedWallet | null } = {},
) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <DepsProvider deps={testDeps(opts.deps)}>
      <WalletProvider initial={opts.wallet ?? null}>
        <RouterProvider router={router} />
      </WalletProvider>
    </DepsProvider>,
  );
}
