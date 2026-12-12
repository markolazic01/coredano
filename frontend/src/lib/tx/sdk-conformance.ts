// Compile-time proof that the adapter's view of the SDK (`SdkV1` in ./sdk.ts)
// fits the real SDK (`coredano-off-chain`, INTERFACES.md 3.3-3.4). The adapter
// loads the module at run time and casts it, so without this a renamed builder
// or a changed input would only fail in the browser. `tsc` fails here instead.
// Type-only: nothing in this file reaches the bundle.
import type * as Real from "coredano-off-chain";
import type { BuiltTx } from "./builders";
import type { SdkV1 } from "./sdk";

type Builder = Exclude<keyof SdkV1, "chainFetcher">;
type Assert<T extends true> = T;

/** What the app passes is a valid input of the real builder. */
type InputFits<K extends Builder> = Parameters<SdkV1[K]>[1] extends Parameters<
  (typeof Real)[K]
>[1]
  ? true
  : false;

/** What the real builder returns is the app's `BuiltTx`. */
type OutputFits<K extends Builder> =
  Awaited<ReturnType<(typeof Real)[K]>> extends BuiltTx ? true : false;

type Fits<K extends Builder> =
  InputFits<K> extends true ? OutputFits<K> : false;

/** The context the adapter builds, with the deployment the backend serves. */
type CtxFits = {
  deployment: Real.Deployment;
  fetcher: ReturnType<typeof Real.chainFetcher>;
  network: Real.Network;
} extends Real.Ctx
  ? true
  : false;

export type SdkConformance = [
  Assert<CtxFits>,
  Assert<Fits<"buildCreate">>,
  Assert<Fits<"buildTake">>,
  Assert<Fits<"buildRepay">>,
  Assert<Fits<"buildClaimDefault">>,
  Assert<Fits<"buildGiveNotice">>,
  Assert<Fits<"buildSetPayouts">>,
  Assert<Fits<"buildClose">>,
  Assert<Fits<"buildWithdrawRewards">>,
  Assert<Fits<"buildDelegatePool">>,
  Assert<Fits<"buildDelegateVote">>,
  Assert<Fits<"buildTransfer">>,
];
