// The real transaction builders: an adapter from the app's views to the SDK
// (INTERFACES.md section 3). The SDK and Mesh load on first use, so they stay
// out of the main chunk (QUALITY.md, Performance: Frontend).
import type {
  Credential,
  Deployment,
  LoanTerms,
  Position,
  WalletInput,
  YieldLoanContext,
} from "coredano-off-chain";
import type { AppConfig, LoanView, OfferView } from "../api/schemas";
import type { Network } from "../env";
import type { TxBuilders, WalletInputs } from "./builders";

type Sdk = typeof import("coredano-off-chain");

export interface SdkBuildersDeps {
  network: Network;
  /** A Blockfrost-compatible base URL without a key: the backend's `/api/chain`. */
  chainUrl: string;
  config: () => Promise<AppConfig>;
  load?: () => Promise<Sdk>;
}

export function deploymentOf(config: AppConfig): Deployment {
  const { network, deployedAt, yieldloan, settings, principal, params } =
    config;
  return { network, deployedAt, yieldloan, settings, principal, params };
}

/** OfferView.lender.stake may be a stake address or a Credential (INTERFACES.md section 4). */
function credentialOf(
  sdk: Sdk,
  stake: OfferView["lender"]["stake"],
): Credential {
  if (typeof stake !== "string") return stake;
  const { stake: cred } = sdk.addressCredentials(stake);
  return cred ?? sdk.addressCredentials(stake).payment;
}

export function termsOf(sdk: Sdk, view: OfferView): LoanTerms {
  return {
    lenderAddress: view.lender.address,
    lenderStake: credentialOf(sdk, view.lender.stake),
    principal: view.principal,
    principalAmount: view.principalAmount,
    repayAmount: view.repayAmount,
    collateralLovelace: view.collateralLovelace,
    durationMs: view.durationMs,
  };
}

/** The builders re-read the position from the chain; the view only names it. */
export function offerPosition(sdk: Sdk, offer: OfferView): Position {
  return {
    kind: "offer",
    name: offer.name,
    utxo: offer.utxo,
    terms: termsOf(sdk, offer),
    expiresAt: offer.expiresAt ?? 0,
  };
}

export function loanPosition(sdk: Sdk, loan: LoanView): Position {
  return {
    kind: "active",
    name: loan.name,
    utxo: loan.utxo,
    terms: termsOf(sdk, loan),
    borrowerAddress: loan.borrowerAddress,
    reserveLovelace: 0n,
    repayFrom: loan.repayFrom,
    defaultFrom: loan.defaultFrom,
  };
}

const walletOf = (w: WalletInputs): WalletInput => ({
  walletAddress: w.address,
  walletUtxos: w.utxos,
  collateralUtxo: w.collateral,
});

export function sdkTxBuilders(deps: SdkBuildersDeps): TxBuilders {
  const load = deps.load ?? (() => import("coredano-off-chain"));
  let fetcher: YieldLoanContext["fetcher"] | undefined;

  async function setup(): Promise<{ sdk: Sdk; ctx: YieldLoanContext }> {
    const [sdk, config] = await Promise.all([load(), deps.config()]);
    fetcher ??= sdk.chainFetcher(deps.chainUrl);
    return {
      sdk,
      ctx: { deployment: deploymentOf(config), fetcher, network: deps.network },
    };
  }

  return {
    createOffer: async (w, { terms, expiresAt }) => {
      const { sdk, ctx } = await setup();
      const { stake } = sdk.addressCredentials(w.address);
      if (stake === null) {
        throw new Error(
          "Lending needs a wallet address with a stake key: the rewards go there.",
        );
      }
      const { policyId, assetName } = ctx.deployment.principal;
      return sdk.buildCreateOffer(ctx, {
        ...walletOf(w),
        terms: {
          ...terms,
          lenderAddress: w.address,
          lenderStake: stake,
          principal: { policyId, assetName },
        },
        expiresAt,
      });
    },
    cancelOffer: async (w, { offer }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildCancelOffer(ctx, {
        ...walletOf(w),
        position: offerPosition(sdk, offer),
      });
    },
    acceptOffer: async (w, { offer, maxFee }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildAcceptOffer(ctx, {
        ...walletOf(w),
        position: offerPosition(sdk, offer),
        maxFee,
      });
    },
    repay: async (w, { loan }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildRepay(ctx, {
        ...walletOf(w),
        position: loanPosition(sdk, loan),
      });
    },
    claimDefault: async (w, { loan }) => {
      const { sdk, ctx } = await setup();
      return sdk.buildClaimDefault(ctx, {
        ...walletOf(w),
        position: loanPosition(sdk, loan),
      });
    },
  };
}
