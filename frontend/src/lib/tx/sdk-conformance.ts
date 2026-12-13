// Compile-time check that `SdkV1` (./sdk.ts) fits the real SDK (INTERFACES.md 3.3-3.4); type-only, nothing reaches the bundle.
import type * as Real from "coredano-off-chain";
import type { BuiltTx } from "./builders";
import type { SdkV1 } from "./sdk";

type Builder = Exclude<keyof SdkV1, "chainFetcher">;
type Assert<T extends true> = T;

type InputFits<K extends Builder> = Parameters<SdkV1[K]>[1] extends Parameters<
  (typeof Real)[K]
>[1]
  ? true
  : false;

type OutputFits<K extends Builder> =
  Awaited<ReturnType<(typeof Real)[K]>> extends BuiltTx ? true : false;

type Fits<K extends Builder> =
  InputFits<K> extends true ? OutputFits<K> : false;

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
