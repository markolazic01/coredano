// Transaction builders: spec/yieldloan.md, Transactions. Each returns the
// built, unsigned transaction; the caller signs and submits. The YieldLoan
// script is always read from the deployment's reference UTxO.
import {
  collateral,
  guard,
  mint,
  output,
  referenceInput,
  spend,
  TxBuilder,
  validity,
  type BuiltTx,
  type Data,
  type NetworkInput,
  type PlutusScriptInput,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";

import { horizonOf, networkOf, readPosition, readSettings } from "./chain.js";
import { addressCredentials, bech32Address, YieldLoanError } from "./data.js";
import {
  encodeActiveDatum,
  encodeOfferDatum,
  mintAction,
  payoutTag,
  spendAction,
} from "./datum.js";
import type { ProtocolSettings } from "./datum.js";
import { protocolFee } from "./fee.js";
import { positionName, quantityOf } from "./position.js";
import type { LoanTerms, Position, UtxoRef, YieldLoanContext } from "./types.js";
import { acceptTimes, claimRange, repayRange, SUBMIT_MARGIN_MS } from "./validity.js";

export interface WalletInput {
  walletAddress: string;
  walletUtxos: UTxO[];
  /** A pure-ADA UTxO of the wallet, put up as collateral for the script. */
  collateralUtxo: UTxO;
}

export interface CreateOfferInput extends WalletInput {
  terms: LoanTerms;
  expiresAt: number;
  /** The current time; defaults to the clock. Injected by tests. */
  now?: number;
}

export interface PositionInput extends WalletInput {
  position: Position;
  /** The current time; defaults to the clock. Injected by tests. */
  now?: number;
}

export interface AcceptOfferInput extends PositionInput {
  maxFee: bigint;
}

const unitOf = (asset: { policyId: string; assetName: string }): string =>
  asset.policyId + asset.assetName;

function yieldloanScript(ctx: YieldLoanContext): PlutusScriptInput {
  const { referenceScript, scriptHash } = ctx.deployment.yieldloan;
  return { reference: referenceScript, scriptHash, version: "V3" };
}

function isCollateral(wallet: WalletInput, u: { input: UtxoRef }): boolean {
  const { input } = wallet.collateralUtxo;
  return u.input.txHash === input.txHash && u.input.outputIndex === input.outputIndex;
}

async function build(
  ctx: YieldLoanContext,
  wallet: WalletInput,
  parts: TxPart[],
  network?: NetworkInput,
): Promise<BuiltTx> {
  const builder = new TxBuilder({
    network: network ?? (await networkOf(ctx)),
    provider: ctx.fetcher,
    ...(ctx.evaluator === undefined ? {} : { evaluator: ctx.evaluator }),
  });
  return builder.build([...parts, collateral({ utxo: wallet.collateralUtxo })], {
    payer: { changeAddress: wallet.walletAddress, utxos: wallet.walletUtxos },
    // Keep the collateral out of coin selection, so the wallet still has it next time.
    canSelect: (u) => !isCollateral(wallet, { input: u }),
  });
}

function burnPart(ctx: YieldLoanContext, name: string): TxPart {
  return mint.plutus({
    script: yieldloanScript(ctx),
    redeemer: { data: mintAction.burnPosition() },
    assets: { [name]: -1n },
    policyId: ctx.deployment.yieldloan.scriptHash,
    label: "burn",
  });
}

function spendPart(ctx: YieldLoanContext, utxo: UTxO, data: Data): TxPart {
  return spend.plutus({
    utxo,
    script: yieldloanScript(ctx),
    redeemer: { data },
    datum: "inline",
    label: "position",
  });
}

// spec/yieldloan.md, Create offer: the checks the mint handler makes, plus an
// expiry far enough ahead that someone can still accept it: an offer born
// expired could only be cancelled.
function checkOffer(
  terms: LoanTerms,
  settings: ProtocolSettings,
  expiresAt: number,
  now: number,
): void {
  const rules: [boolean, string][] = [
    [
      Number.isSafeInteger(expiresAt) && expiresAt - now >= SUBMIT_MARGIN_MS,
      `expires_at must be at least ${String(SUBMIT_MARGIN_MS / 1000)} s from now`,
    ],
    [!settings.paused, "the protocol is paused"],
    [
      unitOf(terms.principal) === unitOf(settings.principal),
      "the principal asset is not the one Settings names",
    ],
    [terms.principalAmount >= settings.minPrincipal, "the principal is below the minimum"],
    [terms.repayAmount >= terms.principalAmount, "the repay amount is below the principal"],
    [terms.collateralLovelace > 0n, "the collateral must be positive"],
    [
      terms.durationMs >= settings.minDurationMs && terms.durationMs <= settings.maxDurationMs,
      "the duration is outside the Settings bounds",
    ],
  ];
  const broken = rules.find(([ok]) => !ok);
  if (broken !== undefined) throw new YieldLoanError(`create offer: ${broken[1]}`);
}

/** The first wallet UTxO that is not the collateral; spent as the NFT's seed. */
function pickSeed(wallet: WalletInput): UTxO {
  const seed = wallet.walletUtxos.find((u) => !isCollateral(wallet, u)) ?? wallet.walletUtxos[0];
  if (seed === undefined) throw new YieldLoanError("the wallet has no UTxOs");
  return seed;
}

export async function buildCreateOfferTx(
  ctx: YieldLoanContext,
  input: CreateOfferInput,
): Promise<BuiltTx> {
  const { utxo: settingsUtxo, settings } = await readSettings(ctx);
  checkOffer(input.terms, settings, input.expiresAt, input.now ?? Date.now());
  const seed = pickSeed(input);
  const name = positionName(seed.input);
  const { scriptHash, address } = ctx.deployment.yieldloan;
  return build(ctx, input, [
    spend.pubKey({ utxo: seed, label: "seed" }),
    referenceInput({ utxo: settingsUtxo, label: "settings" }),
    mint.plutus({
      script: yieldloanScript(ctx),
      redeemer: { data: mintAction.mintPosition(seed.input) },
      assets: { [name]: 1n },
      policyId: scriptHash,
      label: "mint",
    }),
    output({
      address,
      value: {
        [scriptHash + name]: 1n,
        [unitOf(input.terms.principal)]: input.terms.principalAmount,
      },
      datum: { type: "inline", data: encodeOfferDatum(input.terms, input.expiresAt) },
      label: "offer",
    }),
  ]);
}

/** spec/yieldloan.md, Cancel offer: the lender's payment key signs. */
export async function buildCancelOfferTx(
  ctx: YieldLoanContext,
  input: PositionInput,
): Promise<BuiltTx> {
  const { utxo, position } = await readPosition(ctx, input.position, "offer");
  const { payment } = addressCredentials(position.terms.lenderAddress);
  if (payment.type !== "key") {
    throw new YieldLoanError("cancel offer: a script lender cancels through its own script");
  }
  return build(ctx, input, [
    spendPart(ctx, utxo, spendAction.cancelOffer()),
    burnPart(ctx, position.name),
    guard.pubKey({ keyHash: payment.hash, label: "lender" }),
  ]);
}

/** spec/yieldloan.md, Accept offer. */
export async function buildAcceptOfferTx(
  ctx: YieldLoanContext,
  input: AcceptOfferInput,
): Promise<BuiltTx> {
  const [{ utxo, position }, { utxo: settingsUtxo, settings }, network, horizonMs] =
    await Promise.all([
      readPosition(ctx, input.position, "offer"),
      readSettings(ctx),
      networkOf(ctx),
      horizonOf(ctx),
    ]);
  if (settings.paused) throw new YieldLoanError("accept offer: the protocol is paused");
  const { terms } = position;
  const fee = protocolFee(terms.principalAmount, terms.durationMs, settings);
  if (fee > input.maxFee) {
    throw new YieldLoanError(`accept offer: the fee ${String(fee)} is above max_fee`);
  }
  const loan = { ...position, ...terms };
  const times = acceptTimes(network, input.now ?? Date.now(), loan, settings, horizonMs);
  const reserveLovelace = quantityOf(utxo, "lovelace");
  const { scriptHash } = ctx.deployment.yieldloan;
  const parts: TxPart[] = [
    spendPart(ctx, utxo, spendAction.acceptOffer(input.maxFee)),
    referenceInput({ utxo: settingsUtxo, label: "settings" }),
    validity(times.range),
    output({
      address: bech32Address({ type: "script", hash: scriptHash }, terms.lenderStake),
      value: {
        lovelace: terms.collateralLovelace + reserveLovelace,
        [scriptHash + position.name]: 1n,
      },
      datum: {
        type: "inline",
        data: encodeActiveDatum({
          terms,
          borrowerAddress: input.walletAddress,
          reserveLovelace,
          repayFrom: times.repayFrom,
          defaultFrom: times.defaultFrom,
        }),
      },
      label: "loan",
    }),
  ];
  if (fee > 0n) {
    parts.push(
      output({
        address: settings.treasuryAddress,
        value: { [unitOf(terms.principal)]: fee },
        label: "fee",
      }),
    );
  }
  return build(ctx, input, parts, network);
}

/** spec/yieldloan.md, Repay: the lender gets the repay amount and the reserve, tagged. */
export async function buildRepayTx(ctx: YieldLoanContext, input: PositionInput): Promise<BuiltTx> {
  const [{ utxo, position }, network, horizonMs] = await Promise.all([
    readPosition(ctx, input.position, "active"),
    networkOf(ctx),
    horizonOf(ctx),
  ]);
  const { terms } = position;
  const range = repayRange(network, input.now ?? Date.now(), position, horizonMs);
  return build(
    ctx,
    input,
    [
      spendPart(ctx, utxo, spendAction.repay()),
      burnPart(ctx, position.name),
      validity(range),
      output({
        address: terms.lenderAddress,
        value: { lovelace: position.reserveLovelace, [unitOf(terms.principal)]: terms.repayAmount },
        datum: { type: "inline", data: payoutTag(position.name) },
        label: "lender",
      }),
      output({
        address: position.borrowerAddress,
        value: { lovelace: terms.collateralLovelace },
        label: "borrower",
      }),
    ],
    network,
  );
}

/** spec/yieldloan.md, Claim default: the collateral and the reserve go to the lender, tagged. */
export async function buildClaimDefaultTx(
  ctx: YieldLoanContext,
  input: PositionInput,
): Promise<BuiltTx> {
  const [{ utxo, position }, network] = await Promise.all([
    readPosition(ctx, input.position, "active"),
    networkOf(ctx),
  ]);
  const range = claimRange(network, input.now ?? Date.now(), position);
  return build(
    ctx,
    input,
    [
      spendPart(ctx, utxo, spendAction.claimDefault()),
      burnPart(ctx, position.name),
      validity(range),
      output({
        address: position.terms.lenderAddress,
        value: { lovelace: position.terms.collateralLovelace + position.reserveLovelace },
        datum: { type: "inline", data: payoutTag(position.name) },
        label: "lender",
      }),
    ],
    network,
  );
}

// The INTERFACES.md section 3 signatures: unsigned transactions in CBOR hex.
export const buildCreateOffer = async (ctx: YieldLoanContext, input: CreateOfferInput) =>
  (await buildCreateOfferTx(ctx, input)).tx;
export const buildCancelOffer = async (ctx: YieldLoanContext, input: PositionInput) =>
  (await buildCancelOfferTx(ctx, input)).tx;
export const buildAcceptOffer = async (ctx: YieldLoanContext, input: AcceptOfferInput) =>
  (await buildAcceptOfferTx(ctx, input)).tx;
export const buildRepay = async (ctx: YieldLoanContext, input: PositionInput) =>
  (await buildRepayTx(ctx, input)).tx;
export const buildClaimDefault = async (ctx: YieldLoanContext, input: PositionInput) =>
  (await buildClaimDefaultTx(ctx, input)).tx;
