// The backend's own wallets (price signer, keeper), built on the SDK's `connect`. A session is
// opened once per deployment and mnemonic, and reused.
import { deploymentIdentity, type Deployment } from "./deployment.js";
import type { PriceRecord } from "./domain.js";
import type { PricePublisher } from "./price/updater.js";
import type { Sdk, SdkBuilders, WalletSession } from "./sdk.js";

export type Connect = NonNullable<Sdk["connect"]>;

/** Opens (once per deployment) the builders and the wallet of `mnemonic`. */
export function walletFor(
  connect: Connect,
  deployment: () => Deployment | null,
  mnemonic: string,
): () => Promise<{ builders: SdkBuilders; session: WalletSession }> {
  let cached: {
    identity: string;
    value: Promise<{ builders: SdkBuilders; session: WalletSession }>;
  } | null = null;
  return () => {
    const d = deployment();
    if (d === null) return Promise.reject(new Error("not-deployed"));
    const identity = deploymentIdentity(d);
    if (cached?.identity !== identity) {
      const { builders, openWallet } = connect(d);
      const value = openWallet(mnemonic).then((session) => ({ builders, session }));
      // A failed open is retried next time, not cached.
      value.catch(() => {
        cached = null;
      });
      cached = { identity, value };
    }
    return cached.value;
  };
}

/** Propose and apply signed by the admin member key of the wallet (1-of-1 on the devnet). */
export function sdkPricePublisher(
  wallet: () => Promise<{ builders: SdkBuilders; session: WalletSession }>,
): PricePublisher {
  return {
    async propose(record: PriceRecord) {
      const { builders, session } = await wallet();
      return session.run((w) =>
        builders.proposePrice({ ...w, record, signers: [session.keyHash] }),
      );
    },
    async apply() {
      const { builders, session } = await wallet();
      return session.run((w) => builders.applyPrice({ ...w, signers: [session.keyHash] }));
    },
  };
}

/** A reward withdrawal for a `rewards_to = Some(a)` position, paid by the keeper wallet. */
export function sdkWithdraw(
  wallet: () => Promise<{ builders: SdkBuilders; session: WalletSession }>,
): (positionId: string) => Promise<string> {
  return async (positionId) => {
    const { builders, session } = await wallet();
    return session.run((w) => builders.withdrawRewards({ ...w, positionId }));
  };
}
