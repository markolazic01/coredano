// Datums and redeemers of `on-chain/lib/yieldloan/types.ak`. Constructor
// indexes: INTERFACES.md section 1.
import { mConStr, mConStr0, mConStr1, type Data } from "@meshsdk/core";

import {
  anyConstr,
  constr,
  decodeAddress,
  decodeAsset,
  decodeBool,
  decodeCredential,
  encodeAddress,
  encodeAsset,
  encodeCredential,
  field,
  int,
  safeNumber,
  type PlutusJson,
  DataError,
} from "./data.js";
import type { AssetId, LoanTerms, UtxoRef } from "./types.js";

export function encodeLoanTerms(terms: LoanTerms): Data {
  return mConStr0([
    encodeAddress(terms.lenderAddress),
    encodeCredential(terms.lenderStake),
    encodeAsset(terms.principal),
    terms.principalAmount,
    terms.repayAmount,
    terms.collateralLovelace,
    BigInt(terms.durationMs),
  ]);
}

export function decodeLoanTerms(data: PlutusJson): LoanTerms {
  const fields = constr(data, 0, 7);
  return {
    lenderAddress: decodeAddress(field(fields, 0)),
    lenderStake: decodeCredential(field(fields, 1)),
    principal: decodeAsset(field(fields, 2)),
    principalAmount: int(fields[3]),
    repayAmount: int(fields[4]),
    collateralLovelace: int(fields[5]),
    durationMs: safeNumber(int(fields[6])),
  };
}

export interface OfferDatum {
  kind: "offer";
  terms: LoanTerms;
  expiresAt: number;
}

export interface ActiveDatum {
  kind: "active";
  terms: LoanTerms;
  borrowerAddress: string;
  reserveLovelace: bigint;
  repayFrom: number;
  defaultFrom: number;
}

export function encodeOfferDatum(terms: LoanTerms, expiresAt: number): Data {
  return mConStr0([encodeLoanTerms(terms), BigInt(expiresAt)]);
}

export function encodeActiveDatum(datum: Omit<ActiveDatum, "kind">): Data {
  return mConStr1([
    encodeLoanTerms(datum.terms),
    encodeAddress(datum.borrowerAddress),
    datum.reserveLovelace,
    BigInt(datum.repayFrom),
    BigInt(datum.defaultFrom),
  ]);
}

export function decodePositionDatum(data: PlutusJson): OfferDatum | ActiveDatum {
  const { index } = anyConstr(data);
  if (index === 0) {
    const fields = constr(data, 0, 2);
    return {
      kind: "offer",
      terms: decodeLoanTerms(field(fields, 0)),
      expiresAt: safeNumber(int(fields[1])),
    };
  }
  const fields = constr(data, 1, 5);
  return {
    kind: "active",
    terms: decodeLoanTerms(field(fields, 0)),
    borrowerAddress: decodeAddress(field(fields, 1)),
    reserveLovelace: int(fields[2]),
    repayFrom: safeNumber(int(fields[3])),
    defaultFrom: safeNumber(int(fields[4])),
  };
}

// SpendAction: CancelOffer 0, AcceptOffer 1, Repay 2, ClaimDefault 3.
export const spendAction = {
  cancelOffer: (): Data => mConStr(0, []),
  acceptOffer: (maxFee: bigint): Data => mConStr(1, [maxFee]),
  repay: (): Data => mConStr(2, []),
  claimDefault: (): Data => mConStr(3, []),
};

// MintAction: MintPosition 0, BurnPosition 1.
export const mintAction = {
  mintPosition: (seed: UtxoRef): Data =>
    mConStr0([mConStr0([seed.txHash, BigInt(seed.outputIndex)])]),
  burnPosition: (): Data => mConStr1([]),
};

/** The `current` value of the Settings datum: `ProtocolSettings`. */
export interface ProtocolSettings {
  version: number;
  principal: AssetId;
  minPrincipal: bigint;
  minDurationMs: number;
  maxDurationMs: number;
  feeFixedPpm: number;
  feePerYearPpm: number;
  repayWindowMs: number;
  graceMs: number;
  maxValidityMs: number;
  treasuryAddress: string;
  paused: boolean;
}

export function encodeProtocolSettings(settings: ProtocolSettings): Data {
  return mConStr0([
    BigInt(settings.version),
    encodeAsset(settings.principal),
    settings.minPrincipal,
    BigInt(settings.minDurationMs),
    BigInt(settings.maxDurationMs),
    BigInt(settings.feeFixedPpm),
    BigInt(settings.feePerYearPpm),
    BigInt(settings.repayWindowMs),
    BigInt(settings.graceMs),
    BigInt(settings.maxValidityMs),
    encodeAddress(settings.treasuryAddress),
    mConStr(settings.paused ? 1 : 0, []),
  ]);
}

const num = (fields: PlutusJson[], index: number): number => safeNumber(int(fields[index]));

export function decodeProtocolSettings(data: PlutusJson): ProtocolSettings {
  const fields = constr(data, 0, 12);
  return {
    version: num(fields, 0),
    principal: decodeAsset(field(fields, 1)),
    minPrincipal: int(fields[2]),
    minDurationMs: num(fields, 3),
    maxDurationMs: num(fields, 4),
    feeFixedPpm: num(fields, 5),
    feePerYearPpm: num(fields, 6),
    repayWindowMs: num(fields, 7),
    graceMs: num(fields, 8),
    maxValidityMs: num(fields, 9),
    treasuryAddress: decodeAddress(field(fields, 10)),
    paused: decodeBool(field(fields, 11)),
  };
}

// ContractsLibrary SettingsDatum: Constr0 [current, next: Option, next_apply: Option].
export function encodeSettingsDatum(settings: ProtocolSettings): Data {
  return mConStr0([encodeProtocolSettings(settings), mConStr1([]), mConStr1([])]);
}

export function decodeSettingsDatum(data: PlutusJson): ProtocolSettings {
  return decodeProtocolSettings(field(constr(data, 0, 3), 0));
}

/** The payout tag: the bare position name as Plutus bytes (INTERFACES.md section 1). */
export function payoutTag(positionName: string): Data {
  if (!/^[0-9a-f]{64}$/.test(positionName)) throw new DataError("bad position name");
  return positionName;
}
