// `just dev-mock`: the MSW API plus stand-in wallet and builders; loaded only when VITE_API_MOCKS=true.
import { createApiClient } from "../lib/api/client";
import {
  MOCK_NEW_POSITION_ID,
  MOCK_NOW,
  PRINCIPAL_UNIT,
} from "../lib/api/mocks/fixtures";
import type { AppEnv } from "../lib/env";
import { mockTxBuilders } from "../lib/tx/builders";
import { mockAdapters } from "../lib/wallet/mock";
import { loadAdaHistory } from "../lib/adaHistory";
import type { AppDeps } from "./deps";

export function mockDeps(env: AppEnv): AppDeps {
  const offset = MOCK_NOW - Date.now();
  return {
    env,
    api: createApiClient(env.backendUrl),
    listWallets: () => Promise.resolve(mockAdapters(PRINCIPAL_UNIT)),
    builders: mockTxBuilders(MOCK_NEW_POSITION_ID),
    now: () => Date.now() + offset,
    confirmPollMs: 2_000,
    adaHistory: () => loadAdaHistory(),
  };
}
