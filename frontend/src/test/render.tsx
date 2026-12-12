import type { UTxO } from "@meshsdk/common";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { vi } from "vitest";
import type { AppDeps } from "../app/deps";
import { DepsProvider } from "../app/deps";
import { RefreshProvider } from "../app/refresh";
import { routes } from "../app/routes";
import { TxProvider } from "../app/tx";
import { WalletProvider } from "../app/wallet";
import { createApiClient } from "../lib/api/client";
import {
  MOCK_ADDRESS,
  MOCK_NEW_POSITION_ID,
  MOCK_NOW,
  PRINCIPAL_UNIT,
} from "../lib/api/mocks/fixtures";
import { mockTxBuilders } from "../lib/tx/builders";
import type { ConnectedWallet } from "../lib/wallet/types";
import { TEST_ADA_HISTORY } from "./adaHistory";
import { TEST_API } from "./msw";

export const NOW = MOCK_NOW;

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

/** A wallet holding `ada` in one pure-ADA UTxO (plus `tusdc` in a token UTxO). */
export function richWallet(
  ada: number,
  tusdc = 0,
  overrides: Partial<ConnectedWallet> = {},
): ConnectedWallet {
  const pure: UTxO = {
    input: { txHash: "aa", outputIndex: 0 },
    output: {
      address: MOCK_ADDRESS,
      amount: [{ unit: "lovelace", quantity: String(ada * 1_000_000) }],
    },
  };
  const token: UTxO = {
    input: { txHash: "bb", outputIndex: 0 },
    output: {
      address: MOCK_ADDRESS,
      amount: [
        { unit: "lovelace", quantity: "1500000" },
        { unit: PRINCIPAL_UNIT, quantity: String(tusdc * 1_000_000) },
      ],
    },
  };
  const utxos = tusdc > 0 ? [pure, token] : [pure];
  return fakeWallet({
    getUtxos: () => Promise.resolve(utxos),
    getCollateral: () => Promise.resolve(ada >= 5 ? pure : undefined),
    ...overrides,
  });
}

export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    env: { network: "devnet", backendUrl: TEST_API, apiMocks: false },
    api: createApiClient(TEST_API),
    listWallets: () => Promise.resolve([]),
    builders: mockTxBuilders(MOCK_NEW_POSITION_ID),
    now: () => NOW,
    confirmPollMs: 5,
    adaHistory: () => Promise.resolve(TEST_ADA_HISTORY),
    ...overrides,
  };
}

interface Options {
  deps?: Partial<AppDeps>;
  wallet?: ConnectedWallet | null;
}

/** The app's providers around `node`, with test dependencies. */
export function renderWithProviders(node: ReactNode, opts: Options = {}) {
  return render(
    <DepsProvider deps={testDeps(opts.deps)}>
      <RefreshProvider>
        <WalletProvider initial={opts.wallet ?? null}>{node}</WalletProvider>
      </RefreshProvider>
    </DepsProvider>,
  );
}

export function renderApp(
  path: string,
  opts: Options & { basename?: string } = {},
) {
  const router = createMemoryRouter(routes, {
    initialEntries: [path],
    basename: opts.basename ?? "/",
  });
  return renderWithProviders(<RouterProvider router={router} />, opts);
}

/** `node` at "/" inside the transaction provider, with `extra` routes beside it. */
export function renderInTx(
  node: ReactNode,
  opts: Options & { extra?: { path: string; element: ReactNode }[] } = {},
) {
  const router = createMemoryRouter([
    {
      element: (
        <TxProvider>
          <Outlet />
        </TxProvider>
      ),
      children: [{ path: "/", element: node }, ...(opts.extra ?? [])],
    },
  ]);
  return renderWithProviders(<RouterProvider router={router} />, opts);
}
