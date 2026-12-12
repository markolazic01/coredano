// The real transaction builders: an adapter from the app to the v1 SDK
// (docs/v1/INTERFACES.md section 3). The SDK and Mesh load on first use, so
// they stay out of the main chunk (QUALITY.md, Performance: Frontend).
//
// Stream 1c owns the SDK and is rewriting it against the frozen interface;
// until it lands, `SdkV1` below is that interface, typed here from
// INTERFACES.md 3.3-3.4, and the module is cast to it (AGENTS.md rule 8).
import type { UTxO } from "@meshsdk/common";
import type { AppConfig, Network } from "../api/schemas";
import type {
  BuiltTx,
  DRepChoice,
  NewTerms,
  TxBuilders,
  WalletInputs,
} from "./builders";

/** INTERFACES.md 3.1 `DRep`. */
export type SdkDRep =
  { alwaysAbstain: null } | { alwaysNoConfidence: null } | { dRepId: string };

interface SdkCtx {
  deployment: unknown;
  fetcher: unknown;
  network: Network;
}

interface SdkWallet {
  walletAddress: string;
  walletUtxos: UTxO[];
  collateralUtxo: UTxO;
}

type B<A> = (ctx: SdkCtx, w: SdkWallet & A) => Promise<BuiltTx>;

/** The part of the v1 SDK the app uses (INTERFACES.md 3.4). */
export interface SdkV1 {
  /** stage 1's keyless Blockfrost-compatible fetcher (Interface request 1 in docs/v1/status/frontend.md) */
  chainFetcher: (url: string) => unknown;
  buildCreate: B<{
    terms: {
      principal: { policyId: string; assetName: string };
      principalAmount: bigint;
      ratioBps: number;
      minCollateralLovelace: bigint;
      termMs: number;
      end: NewTerms["end"];
      rewardsTo: string | null;
      proceedsTo: string | null;
    };
    expiresAt: number;
    pool: string;
  }>;
  buildTake: B<{ positionId: string; drep?: SdkDRep | null }>;
  buildRepay: B<{ positionId: string }>;
  buildClaimDefault: B<{ positionId: string }>;
  buildGiveNotice: B<{ positionId: string; as: "lender" | "borrower" }>;
  buildSetPayouts: B<{
    positionId: string;
    rewardsTo: string | null;
    proceedsTo: string | null;
  }>;
  buildClose: B<{ positionId: string }>;
  buildWithdrawRewards: B<{ positionId: string }>;
  buildDelegatePool: B<{ positionId: string; pool: string }>;
  buildDelegateVote: B<{ positionId: string; drep: SdkDRep }>;
  buildTransfer: B<{ unit: string; to: string }>;
}

export interface SdkBuildersDeps {
  network: Network;
  /** A Blockfrost-compatible base URL without a key: the backend's `/api/chain`. */
  chainUrl: string;
  config: () => Promise<AppConfig>;
  load?: () => Promise<SdkV1>;
}

export function sdkDRep(d: DRepChoice): SdkDRep {
  switch (d.kind) {
    case "abstain":
      return { alwaysAbstain: null };
    case "noConfidence":
      return { alwaysNoConfidence: null };
    case "drep":
      return { dRepId: d.id };
  }
}

const walletOf = (w: WalletInputs): SdkWallet => ({
  walletAddress: w.address,
  walletUtxos: w.utxos,
  collateralUtxo: w.collateral,
});

/* v8 ignore next 2 -- the real module loads only in a browser build */
const loadSdk = async (): Promise<SdkV1> =>
  (await import("coredano-off-chain")) as unknown as SdkV1;

export function sdkTxBuilders(deps: SdkBuildersDeps): TxBuilders {
  const load = deps.load ?? loadSdk;
  let fetcher: unknown;

  async function setup(): Promise<{
    sdk: SdkV1;
    ctx: SdkCtx;
    config: AppConfig;
  }> {
    const [sdk, config] = await Promise.all([load(), deps.config()]);
    fetcher ??= sdk.chainFetcher(deps.chainUrl);
    return {
      sdk,
      config,
      ctx: { deployment: config.deployment, fetcher, network: deps.network },
    };
  }

  return {
    create: async (w, { terms, expiresAt, pool }) => {
      const { sdk, ctx, config } = await setup();
      const { policyId, assetName } = config.principal;
      return sdk.buildCreate(ctx, {
        ...walletOf(w),
        terms: { ...terms, principal: { policyId, assetName } },
        expiresAt,
        pool,
      });
    },
    take: async (w, { positionId, drep }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildTake(ctx, {
        ...walletOf(w),
        positionId,
        drep: drep === null ? null : sdkDRep(drep),
      });
    },
    repay: async (w, { positionId }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildRepay(ctx, { ...walletOf(w), positionId });
    },
    claim: async (w, { positionId }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildClaimDefault(ctx, { ...walletOf(w), positionId });
    },
    giveNotice: async (w, { positionId, as }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildGiveNotice(ctx, { ...walletOf(w), positionId, as });
    },
    setPayouts: async (w, { positionId, rewardsTo, proceedsTo }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildSetPayouts(ctx, {
        ...walletOf(w),
        positionId,
        rewardsTo,
        proceedsTo,
      });
    },
    close: async (w, { positionId }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildClose(ctx, { ...walletOf(w), positionId });
    },
    withdraw: async (w, { positionId }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildWithdrawRewards(ctx, { ...walletOf(w), positionId });
    },
    changePool: async (w, { positionId, pool }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildDelegatePool(ctx, { ...walletOf(w), positionId, pool });
    },
    changeVote: async (w, { positionId, drep }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildDelegateVote(ctx, {
        ...walletOf(w),
        positionId,
        drep: sdkDRep(drep),
      });
    },
    transfer: async (w, { positionId, unit, to }) => {
      const { sdk, ctx } = await setup();
      const built = await sdk.buildTransfer(ctx, { ...walletOf(w), unit, to });
      return { ...built, positionId: built.positionId || positionId };
    },
  };
}
