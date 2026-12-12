// dn/flows: the v1 use cases on a Yaci devnet, through the SDK. Each step is
// built by the builders, signed by a fresh wallet, submitted to the node and
// checked on chain. It deploys the blueprint named by YIELDLOAN_BLUEPRINT (or
// blueprint/plutus.json), so with the real validators every step is judged by
// the real rules; with a permissive build it checks what the ledger itself
// enforces (certificates, deposits, withdrawals, reference scripts, validity
// ranges, min-ADA).
//
// Needs CARDANO_NETWORK=devnet, INDEXER_URL, YACI_ADMIN_URL and a
// DEPLOYER_MNEMONIC (a fresh one is fine: the faucet funds it). Takes ~6 min.
import type { MeshWallet } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  confirmed,
  connectDeployer,
  deploy,
  TUSDC,
  type Deployer,
} from "../../src/deploy/deploy.js";
import { loadEnv, walletFrom } from "../../src/deploy/env.js";
import { faucet } from "../../src/deploy/faucet.js";
import { newMnemonic } from "../../src/deploy/keygen.js";
import { loadBlueprint } from "../../src/deploy/scripts.js";
import {
  buildApplyPrice,
  buildClose,
  buildCreate,
  buildDelegatePool,
  buildDelegateVote,
  buildProposePrice,
  buildRepay,
  buildSetPayouts,
  buildTake,
  buildWithdrawRewards,
  pickCollateral,
  readPosition,
  readPrice,
  readStakeAccount,
  recordFromUsd,
  type BuiltTx,
  type Ctx,
  type Deployment,
  type LoanTerms,
  type WalletInput,
} from "../../src/yieldloan/index.js";

const env = loadEnv();
const devnetUp =
  env.network === "devnet" &&
  env.indexerUrl !== "" &&
  env.yaciAdminUrl !== "" &&
  env.deployerMnemonic.length > 0;

const ADA = 1_000_000n;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Wait until the wall clock passes `t`, plus a little for the tip to follow. */
const until = async (t: number) => {
  const wait = t - Date.now() + 3_000;
  if (wait > 0) await sleep(wait);
};

interface Party {
  wallet: MeshWallet;
  address: string;
}

describe.skipIf(!devnetUp)("dn/flows", () => {
  let deployer: Deployer;
  let deployment: Deployment;
  let ctx: Ctx;
  let pool: string;
  let lender: Party;
  let borrower: Party;

  async function party(usdc: bigint, lovelace: bigint): Promise<Party> {
    const wallet = await walletFrom(newMnemonic().split(" "), deployer.provider);
    const address = await wallet.getChangeAddress();
    await faucet(deployment, address, { usdc, lovelace }, deployer);
    // A separate small ADA-only UTxO for collateral.
    await faucet(deployment, address, { usdc: 0n, lovelace: 10n * ADA }, deployer);
    return { wallet, address };
  }

  async function input(p: Party): Promise<WalletInput> {
    const walletUtxos = await deployer.provider.fetchAddressUTxOs(p.address);
    return { walletAddress: p.address, walletUtxos, collateralUtxo: pickCollateral(walletUtxos) };
  }

  async function send(p: Party, tx: BuiltTx): Promise<string> {
    const signed = await p.wallet.signTx(tx.cbor, true);
    const hash = await deployer.provider.submitTx(signed);
    await confirmed(deployer.provider, hash);
    return hash;
  }

  beforeAll(async () => {
    deployer = await connectDeployer(env);
    const price = recordFromUsd(0.5, TUSDC.decimals, Date.now() - 30_000);
    deployment = await deploy("devnet", { env, price, blueprint: loadBlueprint(), write: false });
    ctx = { deployment, fetcher: deployer.provider, network: "devnet" };
    const response = await fetch(`${env.indexerUrl.replace(/\/+$/, "")}/pools/registrations`);
    const pools = (await response.json()) as { pool_id_bech32: string }[];
    pool = pools[0]?.pool_id_bech32 ?? "";
    lender = await party(1_000n * ADA, 100n * ADA);
    borrower = await party(0n, 1_000n * ADA);
  });

  const terms = (): LoanTerms => ({
    principal: deployment.principal,
    principalAmount: 100n * ADA,
    ratioBps: 30_000,
    minCollateralLovelace: 10n * ADA,
    termMs: 120_000,
    end: { kind: "payBack" },
    rewardsTo: null,
    proceedsTo: null,
  });

  it("UC1 UC2 UC3 UC4 UC8 create, take, during the loan, repay, close", async () => {
    const created = await buildCreate(ctx, {
      ...(await input(lender)),
      terms: terms(),
      expiresAt: Date.now() + 600_000,
      pool,
    });
    await send(lender, created);
    const id = created.positionId;
    expect((await readPosition(ctx, id))?.datum.state).toBe("offer");
    const account = await readStakeAccount(ctx, id);
    expect(account.registered).toBe(true);

    await send(
      borrower,
      await buildTake(ctx, {
        ...(await input(borrower)),
        positionId: id,
        drep: { alwaysAbstain: null },
      }),
    );
    const active = await readPosition(ctx, id);
    expect(active?.datum.state).toBe("active");
    if (active?.datum.state !== "active" || active.datum.due === null)
      throw new Error("not active");
    // 100 tUSDC × 300% at 0.50 = 600 ADA.
    expect(active.datum.collateralLovelace).toBe(600n * ADA);

    // UC3: a 0 withdrawal (EC-09), pool and vote changes, payouts.
    await send(
      lender,
      await buildWithdrawRewards(ctx, { ...(await input(lender)), positionId: id }),
    );
    await send(
      lender,
      await buildDelegatePool(ctx, { ...(await input(lender)), positionId: id, pool }),
    );
    await send(
      borrower,
      await buildDelegateVote(ctx, {
        ...(await input(borrower)),
        positionId: id,
        drep: { alwaysNoConfidence: null },
      }),
    );
    await send(
      lender,
      await buildSetPayouts(ctx, {
        ...(await input(lender)),
        positionId: id,
        rewardsTo: lender.address,
        proceedsTo: null,
      }),
    );

    // UC4: repay in the window, then UC8: close from Ended(Proceeds).
    await until(active.datum.due - active.datum.clock.repayWindowMs);
    await send(borrower, await buildRepay(ctx, { ...(await input(borrower)), positionId: id }));
    const ended = await readPosition(ctx, id);
    expect(ended?.datum).toMatchObject({ state: "ended", holds: "proceeds" });
    const close = await buildClose(ctx, { ...(await input(lender)), positionId: id });
    const certs = (close.built.prototype.body.certs ?? []).map((c) => (c as { type: string }).type);
    expect(certs).toEqual(["STAKE_DEREGISTRATION"]);
    await send(lender, close);
    expect(await readPosition(ctx, id)).toBeNull();
    // Yaci's /accounts reports no registration state (MeshJS reads any known account as active),
    // so the deregistration is checked on the transaction the node accepted, not on the indexer.
  });

  it("UC8 cancel an Offer", async () => {
    const created = await buildCreate(ctx, {
      ...(await input(lender)),
      terms: terms(),
      expiresAt: Date.now() + 600_000,
      pool,
    });
    await send(lender, created);
    await send(
      lender,
      await buildClose(ctx, { ...(await input(lender)), positionId: created.positionId }),
    );
    expect(await readPosition(ctx, created.positionId)).toBeNull();
  });

  it("UC10 the admin proposes a price and applies it", async () => {
    const admin: Party = { wallet: deployer.wallet, address: deployer.address };
    const record = recordFromUsd(0.45, TUSDC.decimals, Date.now() - 30_000);
    await send(
      admin,
      await buildProposePrice(ctx, {
        ...(await input(admin)),
        record,
        signers: [deployer.keyHash],
      }),
    );
    const pending = await readPrice(ctx);
    expect(pending.next).toEqual(record);
    await until(pending.nextApply ?? 0);
    await send(
      admin,
      await buildApplyPrice(ctx, { ...(await input(admin)), signers: [deployer.keyHash] }),
    );
    expect((await readPrice(ctx)).price).toEqual(record);
  });
});
