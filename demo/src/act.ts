// Runs one scenario step on the devnet through the SDK: build, partial-sign by the actor's
// wallet, submit, wait for the block. Shared by the seeding runner and the e2e fixtures.
import type { MeshWallet, YaciProvider } from "@meshsdk/core";

import type { PositionView } from "./api.js";
import {
  ensureCollateral,
  signSubmit,
  signerWords,
  openWallet,
  walletInput,
  whenDue,
} from "./chain.js";
import type { Deployment } from "./deployments.js";
import type { PriceRecord } from "./price.js";
import { loanTerms, OFFER_LIFETIME_MS, type Scenario, type StepKind } from "./scenarios.js";
import type { BuiltTx, Ctx, DRep, Sdk } from "./sdk.js";

export interface Actor {
  label: string;
  wallet: MeshWallet;
  address: string;
}

export interface Deps {
  sdk: Sdk;
  provider: YaciProvider;
  deployment: Deployment;
  /** Stake pool for new offers (bech32 pool id). */
  pool: string;
  actors: ReadonlyMap<string, Actor>;
}

export const ctxOf = (d: Pick<Deps, "deployment" | "provider">): Ctx => ({
  deployment: d.deployment,
  fetcher: d.provider,
  network: "devnet",
});

export function actorOf(d: Deps, label: string): Actor {
  const a = d.actors.get(label);
  if (a === undefined) throw new Error(`no wallet for ${label}`);
  return a;
}

export const addressOf =
  (d: Pick<Deps, "actors">) =>
  (label: string): string => {
    const a = d.actors.get(label);
    if (a === undefined) throw new Error(`no wallet for ${label}`);
    return a.address;
  };

async function run(
  d: Deps,
  actor: Actor,
  build: (w: Awaited<ReturnType<typeof walletInput>>) => Promise<BuiltTx>,
) {
  const w = await walletInput(actor.wallet, d.provider);
  const built = await build(w);
  const txHash = await signSubmit(actor.wallet, d.provider, built);
  return { txHash, positionId: built.positionId };
}

/** One step of a scenario; `view` is the position as the backend sees it (null before Create). */
export async function performStep(
  d: Deps,
  s: Scenario,
  step: StepKind,
  actorLabel: string,
  view: PositionView | null,
  opts: { drep?: DRep | null; expiresAt?: number } = {},
): Promise<{ txHash: string; positionId: string }> {
  const actor = actorOf(d, actorLabel);
  const ctx = ctxOf(d);
  const id = view?.id ?? "";
  if (step !== "create" && view === null) throw new Error(`${s.id}: ${step} needs a position`);
  switch (step) {
    case "create":
      return run(d, actor, (w) =>
        d.sdk.buildCreate(ctx, {
          ...w,
          terms: loanTerms(s, d.deployment.principal, Date.now(), addressOf(d)),
          expiresAt: opts.expiresAt ?? Date.now() + OFFER_LIFETIME_MS,
          pool: d.pool,
        }),
      );
    case "take":
      return run(d, actor, (w) =>
        d.sdk.buildTake(ctx, { ...w, positionId: id, drep: opts.drep ?? null }),
      );
    case "notice":
      return run(d, actor, (w) =>
        d.sdk.buildGiveNotice(ctx, {
          ...w,
          positionId: id,
          as: actorLabel === s.borrower ? "borrower" : "lender",
        }),
      );
    case "repay":
      return run(d, actor, (w) => d.sdk.buildRepay(ctx, { ...w, positionId: id }));
    case "claim":
      return run(d, actor, (w) => d.sdk.buildClaimDefault(ctx, { ...w, positionId: id }));
    case "close":
      return run(d, actor, (w) => d.sdk.buildClose(ctx, { ...w, positionId: id }));
    case "transfer-lender": {
      const to = addressOf(d)(s.buyer ?? "");
      const unit = view?.units.lender ?? "";
      return run(d, actor, (w) => d.sdk.buildTransfer(ctx, { ...w, unit, to }));
    }
  }
}

/** Proposes then applies a price record, signed by the admin member key (spec 4.3, UC10). */
export async function publishPrice(
  d: Omit<Deps, "actors" | "pool">,
  record: PriceRecord,
): Promise<string> {
  const admin = await openWallet(signerWords().join(" "), d.provider);
  const actor: Actor = { label: "admin", wallet: admin, address: await admin.getChangeAddress() };
  await ensureCollateral(d.provider, actor.address);
  // The price record's own admin (review 2); older deployment files have only the protocol admin.
  const priceAdmin = d.deployment.priceAdmin ?? d.deployment.admin;
  const signers = priceAdmin.members.slice(0, priceAdmin.threshold);
  const ctx = ctxOf(d);
  const full = { ...d, actors: new Map(), pool: "" } satisfies Deps;
  await run(full, actor, (w) => d.sdk.buildProposePrice(ctx, { ...w, record, signers }));
  // The proposal applies from its validity start: the SDK says when (too-early, retryAt).
  const applied = await whenDue(() =>
    run(full, actor, (w) => d.sdk.buildApplyPrice(ctx, { ...w, signers })),
  );
  return applied.txHash;
}
