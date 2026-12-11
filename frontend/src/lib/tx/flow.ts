// Build → sign → submit. Each step reports itself so the sheet can say what is
// happening; every step has a timeout and the caller may abandon the flow.
import { ApiError, type ApiClient } from "../api/client";
import type { AppConfig } from "../api/schemas";
import { SubmitOutcomeUnknown } from "../errors";
import { WalletError, type ConnectedWallet } from "../wallet/types";
import type { TxBuilders, WalletInputs } from "./builders";
import type { FlowStep } from "./machine";
import { protocolFee, type TxAction } from "./summary";
import { txHashOf } from "./txHash";

/** TX-3: nothing in the flow may hang forever. */
export const BUILD_TIMEOUT_MS = 60_000;
export const SIGN_TIMEOUT_MS = 180_000;

export function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  onTimeout: () => Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(onTimeout());
    }, ms);
  });
  return Promise.race([p, late]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * The wallet's inputs, re-read now. A wallet that switched account or network
 * since connecting is stopped here, before the builders use a stale address
 * as change address or lender (WAL-1, WAL-2).
 */
export async function walletInputs(
  wallet: ConnectedWallet,
): Promise<WalletInputs> {
  if (wallet.check) {
    const now = await wallet.check();
    if (!now.networkOk) {
      throw new WalletError(
        "wrong-network",
        "Your wallet is on another network. Switch it back, then try again.",
      );
    }
    if (now.address !== wallet.address) {
      throw new WalletError(
        "account-changed",
        "Your wallet switched account. Reconnect to use the new one.",
      );
    }
  }
  let utxos, collateral;
  try {
    [utxos, collateral] = await Promise.all([
      wallet.getUtxos(),
      wallet.getCollateral(),
    ]);
  } catch (e) {
    throw new WalletError(
      "locked",
      "Your wallet did not answer. Unlock it, then try again.",
      e,
    );
  }
  if (!collateral) {
    throw new WalletError(
      "no-collateral",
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

/** Thrown when the user closed the sheet mid-flow: stop quietly, never submit. */
export class FlowAbandoned extends Error {
  constructor() {
    super("abandoned");
    this.name = "FlowAbandoned";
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
  hooks: { onStep: (step: FlowStep) => void; alive: () => boolean },
): Promise<string> {
  const still = () => {
    if (!hooks.alive()) throw new FlowAbandoned();
  };
  hooks.onStep("building");
  const unsigned = await withTimeout(
    walletInputs(deps.wallet).then((inputs) =>
      buildTx(deps.builders, inputs, action, deps.config),
    ),
    BUILD_TIMEOUT_MS,
    () =>
      new WalletError(
        "timeout",
        "Preparing the transaction timed out. Try again.",
      ),
  );
  still();
  hooks.onStep("signing");
  const signed = await withTimeout(
    deps.wallet.signTx(unsigned),
    SIGN_TIMEOUT_MS,
    () =>
      new WalletError(
        "timeout",
        "Your wallet did not answer. Nothing was sent. Try again.",
      ),
  );
  still();
  hooks.onStep("submitting");
  try {
    const { txHash } = await deps.api.submit(signed);
    return txHash;
  } catch (e) {
    // TX-4: the relay may have reached the node; never invite a second signature.
    if (
      e instanceof ApiError &&
      (e.code === "submit_failed" ||
        e.code === "timeout" ||
        e.code === "network")
    ) {
      throw new SubmitOutcomeUnknown(txHashOf(signed), e);
    }
    throw e;
  }
}

/** True once the backend has indexed `txHash` for this position (or, for a new offer, lists it). */
export function isIndexed(
  api: ApiClient,
  t: { kind: TxAction["kind"]; name: string | null; txHash: string },
): () => Promise<boolean> {
  if (t.kind === "createOffer" || t.name === null) {
    return async () =>
      (await api.offers()).offers.some((o) => o.utxo.txHash === t.txHash);
  }
  const name = t.name;
  return async () =>
    (await api.position(name)).events.some((e) => e.txHash === t.txHash);
}
