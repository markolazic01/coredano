// Build → sign → submit → wait for the indexer. Each step reports its stage
// so the screen can say what is happening.
import type { ApiClient } from "../api/client";
import type { AppConfig } from "../api/schemas";
import { WalletError, type ConnectedWallet } from "../wallet/types";
import type { TxBuilders, WalletInputs } from "./builders";
import { protocolFee, type TxAction } from "./summary";

export type TxStage = "building" | "signing" | "submitting";

export async function walletInputs(
  wallet: ConnectedWallet,
): Promise<WalletInputs> {
  const [utxos, collateral] = await Promise.all([
    wallet.getUtxos(),
    wallet.getCollateral(),
  ]);
  if (!collateral) {
    throw new WalletError(
      "unknown",
      "Your wallet needs a little ADA set aside as collateral (5 ADA or more, no tokens).",
    );
  }
  return {
    address: wallet.address,
    stakeAddress: wallet.stakeAddress,
    utxos,
    collateral,
  };
}

export function buildTx(
  builders: TxBuilders,
  w: WalletInputs,
  action: TxAction,
  config: AppConfig,
): Promise<string> {
  switch (action.kind) {
    case "acceptOffer": {
      const { offer } = action;
      const maxFee = protocolFee(
        offer.principalAmount,
        offer.durationMs,
        config.params,
      );
      return builders.acceptOffer(w, { offer, maxFee });
    }
    case "createOffer":
      return builders.createOffer(w, {
        terms: action.terms,
        expiresAt: action.expiresAt,
      });
    case "cancelOffer":
      return builders.cancelOffer(w, { offer: action.offer });
    case "repay":
      return builders.repay(w, { loan: action.loan });
    case "claimDefault":
      return builders.claimDefault(w, { loan: action.loan });
  }
}

export async function runTx(
  action: TxAction,
  deps: {
    builders: TxBuilders;
    api: ApiClient;
    wallet: ConnectedWallet;
    config: AppConfig;
  },
  onStage: (stage: TxStage) => void,
): Promise<string> {
  onStage("building");
  const inputs = await walletInputs(deps.wallet);
  const unsigned = await buildTx(deps.builders, inputs, action, deps.config);
  onStage("signing");
  const signed = await deps.wallet.signTx(unsigned);
  onStage("submitting");
  const { txHash } = await deps.api.submit(signed);
  return txHash;
}

/** True once the backend has indexed `txHash` for this action's position. */
export function isIndexed(
  api: ApiClient,
  action: TxAction,
  txHash: string,
): () => Promise<boolean> {
  if (action.kind === "createOffer") {
    return async () =>
      (await api.offers()).offers.some((o) => o.utxo.txHash === txHash);
  }
  const name =
    action.kind === "repay" || action.kind === "claimDefault"
      ? action.loan.name
      : action.offer.name;
  return async () =>
    (await api.position(name)).events.some((e) => e.txHash === txHash);
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Polls `check` until it holds; errors count as "not yet". False after `tries`. */
export async function waitFor(
  check: () => Promise<boolean>,
  opts: {
    intervalMs?: number;
    tries?: number;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<boolean> {
  const { intervalMs = 2_000, tries = 45, wait = sleep } = opts;
  for (let i = 0; i < tries; i++) {
    if (await check().catch(() => false)) return true;
    await wait(intervalMs);
  }
  return false;
}
