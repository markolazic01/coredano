// Build → sign → submit. Each step reports itself so the sheet can say what is
// happening; every step has a timeout and the caller may abandon the flow.
import { ApiError, type ApiClient } from "../api/client";
import { SubmitOutcomeUnknown } from "../errors";
import { WalletError, type ConnectedWallet } from "../wallet/types";
import type { BuiltTx, TxBuilders, WalletInputs } from "./builders";
import type { FlowStep } from "./machine";
import type { TxAction } from "./summary";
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
): Promise<BuiltTx> {
  switch (action.kind) {
    case "create":
      return builders.create(w, {
        terms: action.terms,
        expiresAt: action.expiresAt,
        pool: action.pool,
      });
    case "take":
      return builders.take(w, {
        positionId: action.offer.id,
        drep: action.drep,
      });
    case "repay":
      return builders.repay(w, { positionId: action.position.id });
    case "claim":
      return builders.claim(w, { positionId: action.position.id });
    case "giveNotice":
      return builders.giveNotice(w, {
        positionId: action.position.id,
        as: action.as,
      });
    case "setPayouts":
      return builders.setPayouts(w, {
        positionId: action.position.id,
        rewardsTo: action.rewardsTo,
        proceedsTo: action.proceedsTo,
      });
    case "close":
      return builders.close(w, { positionId: action.position.id });
    case "withdraw":
      return builders.withdraw(w, { positionId: action.position.id });
    case "changePool":
      return builders.changePool(w, {
        positionId: action.position.id,
        pool: action.pool,
      });
    case "changeVote":
      return builders.changeVote(w, {
        positionId: action.position.id,
        drep: action.drep,
      });
    case "transfer":
      return builders.transfer(w, {
        positionId: action.position.id,
        unit: action.unit,
        to: action.to,
      });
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
  },
  hooks: { onStep: (step: FlowStep) => void; alive: () => boolean },
): Promise<Sent> {
  const still = () => {
    if (!hooks.alive()) throw new FlowAbandoned();
  };
  hooks.onStep("building");
  const built = await withTimeout(
    walletInputs(deps.wallet).then((inputs) =>
      buildTx(deps.builders, inputs, action),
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
    deps.wallet.signTx(built.cbor),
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
    return { txHash, positionId: built.positionId, validTo: built.validTo };
  } catch (e) {
    // TX-4: the relay may have reached the node; never invite a second signature.
    if (
      e instanceof ApiError &&
      (e.code === "submit_failed" ||
        e.code === "timeout" ||
        e.code === "network")
    ) {
      throw new SubmitOutcomeUnknown(txHashOf(signed), e, {
        positionId: built.positionId,
        validTo: built.validTo,
      });
    }
    throw e;
  }
}

/** What a sent transaction is tracked by. */
export interface Sent {
  txHash: string;
  /** the position it touches; a Create's new position id comes from the builder */
  positionId: string;
  /** the validity upper bound, when the builder set one */
  validTo: number | null;
}

/** True once the backend has indexed `txHash` as an event of its position. */
export function isIndexed(
  api: ApiClient,
  t: { name: string | null; txHash: string },
): () => Promise<boolean> {
  const name = t.name;
  if (name === null) return () => Promise.resolve(false);
  return async () =>
    (await api.position(name)).events.some((e) => e.txHash === t.txHash);
}
