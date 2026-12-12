// Codecs for every datum and redeemer of on-chain/lib/yieldloan/types.ak and the
// ContractsLibrary Settings datum: INTERFACES.md section 1.2 (constructor
// indexes and field order frozen). Encoders produce Plutus JSON; decoders take
// it and throw `DataError` on any other shape.
import {
  anyConstr,
  b,
  bool,
  bytes,
  con,
  constr,
  decodeAddress,
  decodeAsset,
  decodeBool,
  decodeOption,
  encodeAddress,
  encodeAsset,
  field,
  i,
  int,
  NONE,
  num,
  some,
  type PlutusJson,
} from "./data.js";
import { DataError } from "./errors.js";
import type {
  EndOfTerm,
  Fraction,
  Holding,
  LoanClock,
  LoanTerms,
  Network,
  PositionDatum,
  PriceRecord,
  ProtocolSettings,
  StakeTemplate,
  UtxoRef,
} from "./types.js";

const NETWORKS: readonly Network[] = ["devnet", "preview", "preprod"];

/** Addresses are test-network (id 0) on every network the SDK serves. */
function checkNetwork(network: Network): void {
  if (!NETWORKS.includes(network)) throw new DataError(`unknown network ${network}`);
}

const HASH28 = /^[0-9a-f]{56}$/;

// EndOfTerm = PayBack 0 [] | KeepLending 1 [until] | Renewable 2 []
export function encodeEndOfTerm(end: EndOfTerm): PlutusJson {
  switch (end.kind) {
    case "payBack":
      return con(0);
    case "keepLending":
      return con(1, [i(end.until)]);
    case "renewable":
      return con(2);
  }
}

export function decodeEndOfTerm(data: PlutusJson): EndOfTerm {
  const { index } = anyConstr(data);
  if (index === 0) return (constr(data, 0, 0), { kind: "payBack" });
  if (index === 1) return { kind: "keepLending", until: num(constr(data, 1, 1), 0) };
  if (index === 2) return (constr(data, 2, 0), { kind: "renewable" });
  throw new DataError("expected an EndOfTerm");
}

const optionalAddress = (address: string | null): PlutusJson =>
  address === null ? NONE : some(encodeAddress(address));

export function encodeLoanTerms(terms: LoanTerms, network: Network = "devnet"): PlutusJson {
  checkNetwork(network);
  return con(0, [
    encodeAsset(terms.principal),
    i(terms.principalAmount),
    i(terms.ratioBps),
    i(terms.minCollateralLovelace),
    i(terms.termMs),
    encodeEndOfTerm(terms.end),
    optionalAddress(terms.rewardsTo),
    optionalAddress(terms.proceedsTo),
  ]);
}

export function decodeLoanTerms(data: PlutusJson, network: Network = "devnet"): LoanTerms {
  checkNetwork(network);
  const f = constr(data, 0, 8);
  return {
    principal: decodeAsset(field(f, 0)),
    principalAmount: int(f[1]),
    ratioBps: num(f, 2),
    minCollateralLovelace: int(f[3]),
    termMs: num(f, 4),
    end: decodeEndOfTerm(field(f, 5)),
    rewardsTo: decodeOption(field(f, 6), decodeAddress),
    proceedsTo: decodeOption(field(f, 7), decodeAddress),
  };
}

export function encodeLoanClock(clock: LoanClock): PlutusJson {
  return con(0, [i(clock.repayWindowMs), i(clock.graceMs), i(clock.noticeMs)]);
}

export function decodeLoanClock(data: PlutusJson): LoanClock {
  const f = constr(data, 0, 3);
  return { repayWindowMs: num(f, 0), graceMs: num(f, 1), noticeMs: num(f, 2) };
}

const HOLDINGS: readonly Holding[] = ["nothing", "proceeds", "collateral"];

export function encodeHolding(holds: Holding): PlutusJson {
  return con(HOLDINGS.indexOf(holds));
}

export function decodeHolding(data: PlutusJson): Holding {
  const { index, fields } = anyConstr(data);
  const holds = HOLDINGS[index];
  if (holds === undefined || fields.length !== 0) throw new DataError("expected a Holding");
  return holds;
}

// PositionDatum = Offer 0 [terms, cycle, expires_at]
//               | Active 1 [terms, cycle, collateral, opened_at, due, clock]
//               | Ended 2 [terms, cycle, holds]
export function encodePositionDatum(d: PositionDatum, network: Network = "devnet"): PlutusJson {
  const terms = encodeLoanTerms(d.terms, network);
  switch (d.state) {
    case "offer":
      return con(0, [terms, i(d.cycle), i(d.expiresAt)]);
    case "active":
      return con(1, [
        terms,
        i(d.cycle),
        i(d.collateralLovelace),
        i(d.openedAt),
        d.due === null ? NONE : some(i(d.due)),
        encodeLoanClock(d.clock),
      ]);
    case "ended":
      return con(2, [terms, i(d.cycle), encodeHolding(d.holds)]);
  }
}

export function decodePositionDatum(data: PlutusJson, network: Network = "devnet"): PositionDatum {
  const { index } = anyConstr(data);
  if (index === 0) {
    const f = constr(data, 0, 3);
    return {
      state: "offer",
      terms: decodeLoanTerms(field(f, 0), network),
      cycle: num(f, 1),
      expiresAt: num(f, 2),
    };
  }
  if (index === 1) {
    const f = constr(data, 1, 6);
    return {
      state: "active",
      terms: decodeLoanTerms(field(f, 0), network),
      cycle: num(f, 1),
      collateralLovelace: int(f[2]),
      openedAt: num(f, 3),
      due: decodeOption(field(f, 4), (d) => num([d], 0)),
      clock: decodeLoanClock(field(f, 5)),
    };
  }
  if (index === 2) {
    const f = constr(data, 2, 3);
    return {
      state: "ended",
      terms: decodeLoanTerms(field(f, 0), network),
      cycle: num(f, 1),
      holds: decodeHolding(field(f, 2)),
    };
  }
  throw new DataError("expected a PositionDatum");
}

export function encodeFraction(f: Fraction): PlutusJson {
  return con(0, [i(f.num), i(f.den)]);
}

export function decodeFraction(data: PlutusJson): Fraction {
  const f = constr(data, 0, 2);
  return { num: int(f[0]), den: int(f[1]) };
}

export function encodeProtocolSettings(
  s: ProtocolSettings,
  network: Network = "devnet",
): PlutusJson {
  checkNetwork(network);
  return con(0, [
    i(s.version),
    encodeAsset(s.principal),
    i(s.minPrincipal),
    i(s.minDurationMs),
    i(s.maxDurationMs),
    i(s.feeFixedPpm),
    i(s.feePerYearPpm),
    i(s.repayWindowMs),
    i(s.graceMs),
    i(s.maxValidityMs),
    encodeAddress(s.treasuryAddress),
    bool(s.paused),
    i(s.minRatioBps),
    i(s.maxRatioBps),
    encodeAsset(s.priceNft),
    i(s.maxPriceAgeMs),
    encodeFraction(s.minPrice),
    encodeFraction(s.maxPrice),
    i(s.noticeMs),
    i(s.treasuryShareBps),
  ]);
}

export function decodeProtocolSettings(
  data: PlutusJson,
  network: Network = "devnet",
): ProtocolSettings {
  checkNetwork(network);
  const f = constr(data, 0, 20);
  return {
    version: num(f, 0),
    principal: decodeAsset(field(f, 1)),
    minPrincipal: int(f[2]),
    minDurationMs: num(f, 3),
    maxDurationMs: num(f, 4),
    feeFixedPpm: num(f, 5),
    feePerYearPpm: num(f, 6),
    repayWindowMs: num(f, 7),
    graceMs: num(f, 8),
    maxValidityMs: num(f, 9),
    treasuryAddress: decodeAddress(field(f, 10)),
    paused: decodeBool(field(f, 11)),
    minRatioBps: num(f, 12),
    maxRatioBps: num(f, 13),
    priceNft: decodeAsset(field(f, 14)),
    maxPriceAgeMs: num(f, 15),
    minPrice: decodeFraction(field(f, 16)),
    maxPrice: decodeFraction(field(f, 17)),
    noticeMs: num(f, 18),
    treasuryShareBps: num(f, 19),
  };
}

export function encodePriceRecord(p: PriceRecord): PlutusJson {
  return con(0, [i(p.num), i(p.den), i(p.asOf)]);
}

export function decodePriceRecord(data: PlutusJson): PriceRecord {
  const f = constr(data, 0, 3);
  return { num: int(f[0]), den: int(f[1]), asOf: num(f, 2) };
}

// ContractsLibrary SettingsDatum = Constr0 [current, next: Option<Data>, next_apply: Option<Int>]
export function encodeSettingsDatum(
  current: PlutusJson,
  next: PlutusJson | null = null,
  nextApply: number | null = null,
): PlutusJson {
  return con(0, [
    current,
    next === null ? NONE : some(next),
    nextApply === null ? NONE : some(i(nextApply)),
  ]);
}

export function decodeSettingsDatum(data: PlutusJson): {
  current: PlutusJson;
  next: PlutusJson | null;
  nextApply: number | null;
} {
  const f = constr(data, 0, 3);
  return {
    current: field(f, 0),
    next: decodeOption(field(f, 1), (d) => d),
    nextApply: decodeOption(field(f, 2), (d) => num([d], 0)),
  };
}

export function encodeStakeTemplate(t: StakeTemplate): PlutusJson {
  return con(0, [b(t.prefix), b(t.middle), b(t.suffix)]);
}

export function decodeStakeTemplate(data: PlutusJson): StakeTemplate {
  const f = constr(data, 0, 3);
  return { prefix: bytes(f[0]), middle: bytes(f[1]), suffix: bytes(f[2]) };
}

/** stdlib v4 `OutputReference` = Constr0 [tx_hash, output_index]. */
export function encodeOutputReference(ref: UtxoRef): PlutusJson {
  return con(0, [b(ref.txHash), i(ref.outputIndex)]);
}

export type SpendActionName =
  "take" | "repay" | "claimDefault" | "giveNotice" | "setPayouts" | "close";

export const SPEND_ACTIONS: readonly SpendActionName[] = [
  "take",
  "repay",
  "claimDefault",
  "giveNotice",
  "setPayouts",
  "close",
];

/** SpendAction = Take 0 | Repay 1 | ClaimDefault 2 | GiveNotice 3 | SetPayouts 4 | Close 5. */
export function spendRedeemer(action: SpendActionName): PlutusJson {
  return con(SPEND_ACTIONS.indexOf(action));
}

export function decodeSpendRedeemer(data: PlutusJson): SpendActionName {
  const { index, fields } = anyConstr(data);
  const action = SPEND_ACTIONS[index];
  if (action === undefined || fields.length !== 0) throw new DataError("expected a SpendAction");
  return action;
}

/** MintAction = Create 0 [seed] | ByPosition 1 []. */
export function mintRedeemer(action: { create: UtxoRef } | "byPosition"): PlutusJson {
  return action === "byPosition" ? con(1) : con(0, [encodeOutputReference(action.create)]);
}

/** StakeAction = Certify 0 | Withdraw 1. */
export function stakeRedeemer(action: "certify" | "withdraw"): PlutusJson {
  return con(action === "certify" ? 0 : 1);
}

/** The payout tag: inline datum `B position_id` (INTERFACES.md section 1.3). */
export function payoutTag(positionId: string): PlutusJson {
  if (!HASH28.test(positionId)) throw new DataError("a position id is 28 bytes of hex");
  return b(positionId);
}

/** The treasury tag: inline datum `B stake_script_hash`. */
export function treasuryTag(stakeHash: string): PlutusJson {
  if (!HASH28.test(stakeHash)) throw new DataError("a stake script hash is 28 bytes of hex");
  return b(stakeHash);
}
