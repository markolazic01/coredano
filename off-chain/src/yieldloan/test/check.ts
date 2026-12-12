// An executable mirror of the validators' rules (STATE_MACHINES.md sections 3
// and 4), over a `TxView`. Every transaction the SDK builds in the model tests
// must pass it; mutated transactions must fail it with the rule's id. It is the
// SDK's own reading of the spec: the devnet tests (test/v1/) check that the
// real validators agree.
import type { UTxO } from "@meshsdk/core";

import { decodePrice, decodeSettings, quantityOf } from "../chain.js";
import { decodePositionDatum } from "../codec.js";
import { addressCredentials, parseDatum } from "../data.js";
import { borrowerTokenName, lenderTokenName, positionIdOf, stateTokenName } from "../ids.js";
import { collateralFor, fractionLte, protocolFee, treasuryShareMin } from "../money.js";
import { MIN_RESERVE_LOVELACE, payoutProblem, termsProblem } from "../rules.js";
import { positionAddress, stakeScript } from "../scripts.js";
import { dueAtTake, noticeDue } from "../time.js";
import type {
  ActiveDatum,
  Deployment,
  Position,
  PositionDatum,
  PriceRecord,
  ProtocolSettings,
} from "../types.js";
import { lovelaceOf, valueOf, type TxView } from "./view.js";

type Ids = string[];

const unitOf = (a: { policyId: string; assetName: string }) => a.policyId + a.assetName;

function datumOf(u: UTxO): PositionDatum | null {
  try {
    return u.output.plutusData === undefined
      ? null
      : decodePositionDatum(parseDatum(u.output.plutusData));
  } catch {
    return null;
  }
}

function tagOf(u: UTxO): string | null {
  try {
    const data = u.output.plutusData === undefined ? null : parseDatum(u.output.plutusData);
    return data !== null && "bytes" in data ? data.bytes : null;
  } catch {
    return null;
  }
}

const atLoan = (d: Deployment) => (u: UTxO) => {
  try {
    const { payment } = addressCredentials(u.output.address);
    return payment.type === "script" && payment.hash === d.loan.scriptHash;
  } catch {
    return false;
  }
};

/** `value` holds exactly these units (lovelace included), nothing else. */
function valueIs(u: UTxO, expected: Record<string, bigint>): boolean {
  const actual = valueOf(u);
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  return [...keys].every((k) => (actual[k] ?? 0n) === (expected[k] ?? 0n));
}

/** Only lovelace and `allowed` units in `u`. */
const only = (u: UTxO, allowed: string[]) =>
  u.output.amount.every((a) => a.unit === "lovelace" || allowed.includes(a.unit));

export class Checker {
  constructor(
    readonly deployment: Deployment,
    readonly view: TxView,
  ) {}

  get policy(): string {
    return this.deployment.loan.policyId;
  }

  loanInputs(): UTxO[] {
    return this.view.inputs.filter(atLoan(this.deployment));
  }

  loanOutputs(): UTxO[] {
    return this.view.outputs.filter(atLoan(this.deployment));
  }

  /** Mint under the loan policy, by asset name. */
  policyMint(): Record<string, bigint> {
    const out: Record<string, bigint> = {};
    for (const [unit, q] of Object.entries(this.view.mint)) {
      if (unit.startsWith(this.policy)) {
        out[unit.slice(this.policy.length)] = q;
      }
    }
    return out;
  }

  mintIs(expected: Record<string, bigint>): boolean {
    const actual = this.policyMint();
    const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
    return [...keys].every((k) => (actual[k] ?? 0n) === (expected[k] ?? 0n));
  }

  /** In a spent input, or minted (+1) by this transaction. */
  present(unit: string): boolean {
    return (
      this.view.inputs.some((u) => quantityOf(u, unit) > 0n) || (this.view.mint[unit] ?? 0n) > 0n
    );
  }

  settings(): ProtocolSettings | null {
    for (const u of this.view.refInputs) {
      const s = decodeSettings(u, this.deployment);
      if (s !== null) return s;
    }
    return null;
  }

  price(nft: { policyId: string; assetName: string }): PriceRecord | null {
    for (const u of this.view.refInputs) {
      if (quantityOf(u, unitOf(nft)) !== 1n) continue;
      return decodePrice(u, this.deployment);
    }
    return null;
  }

  /** SM-G01, NP-11, NP-12: rules every transaction keeps. */
  general(): Ids {
    const failed: Ids = [];
    if (this.loanInputs().length > 1) failed.push("SM-G01");
    for (const u of this.loanOutputs()) {
      const d = datumOf(u);
      const principal = d === null ? "" : unitOf(d.terms.principal);
      const states = u.output.amount.filter((a) => a.unit.startsWith(this.policy));
      if (!only(u, [principal, ...states.map((a) => a.unit)]) || states.length !== 1) {
        failed.push("NP-11");
      }
      if (u.output.scriptRef !== undefined) failed.push("NP-12");
    }
    return failed;
  }

  /** The one continuing position output, at the address its state requires. */
  private continuing(id: string): { u: UTxO; d: PositionDatum } | null {
    const outs = this.loanOutputs();
    const [u] = outs;
    if (outs.length !== 1 || u === undefined) return null;
    const d = datumOf(u);
    if (d === null || u.output.address !== positionAddress(this.deployment, id, d.state))
      return null;
    if (quantityOf(u, this.policy + stateTokenName(id)) !== 1n) return null;
    return { u, d };
  }

  create(): Ids {
    const failed: Ids = [];
    const minted = Object.entries(this.policyMint()).filter(([, q]) => q > 0n);
    const state = minted.find(([name]) => name.startsWith("00"));
    const id = state?.[0].slice(2) ?? "";
    const seedSpent = this.view.inputs.some((u) => positionIdOf(u.input) === id);
    if (!seedSpent || !this.mintIs({ [stateTokenName(id)]: 1n, [lenderTokenName(id)]: 1n })) {
      failed.push("SM-C01");
    }
    const out = this.continuing(id);
    if (
      out?.d.state !== "offer" ||
      out.d.cycle !== 0 ||
      out.u.output.scriptRef !== undefined ||
      !valueIs(out.u, {
        lovelace: lovelaceOf(out.u),
        [this.policy + stateTokenName(id)]: 1n,
        [unitOf(out.d.terms.principal)]: out.d.terms.principalAmount,
      })
    ) {
      failed.push("SM-C02");
    }
    if (out !== null && lovelaceOf(out.u) < MIN_RESERVE_LOVELACE) failed.push("SM-C06");
    const s = this.settings();
    if (s === null || s.paused) failed.push("SM-C04");
    if (out !== null && s !== null && termsProblem(out.d.terms, s, this.policy) !== null) {
      failed.push("SM-C03");
    }
    const hash = stakeScript(this.deployment, id).hash;
    if (!this.view.certs.some((c) => c.kind === "register" && c.hash === hash))
      failed.push("SM-C05");
    return failed;
  }

  take(before: Position): Ids {
    const failed: Ids = [];
    const { id } = before;
    const offer = before.datum;
    if (offer.state !== "offer") return ["SM-T01"];
    const s = this.settings();
    if (s === null || s.paused) return ["SM-T03"];
    const { validFrom: lower, validTo: upper } = this.view;
    if (
      lower === null ||
      upper === null ||
      upper > offer.expiresAt ||
      upper - lower > s.maxValidityMs
    ) {
      failed.push("SM-T02");
    }
    const p = this.price(s.priceNft);
    if (
      p === null ||
      lower === null ||
      p.num <= 0n ||
      p.den <= 0n ||
      p.asOf > lower ||
      lower - p.asOf > s.maxPriceAgeMs ||
      !fractionLte(s.minPrice, p) ||
      !fractionLte(p, s.maxPrice)
    ) {
      failed.push("SM-T04");
    }
    const out = this.continuing(id);
    const active = out?.d.state === "active" ? out.d : null;
    if (
      active !== null &&
      p !== null &&
      active.collateralLovelace !== collateralFor(offer.terms, p)
    ) {
      failed.push("SM-T05");
    }
    if (!this.mintIs({ [borrowerTokenName(id, offer.cycle)]: 1n })) failed.push("SM-T06");
    const reserve = before.lovelace;
    if (
      active === null ||
      out === null ||
      JSON.stringify(active.terms, big) !== JSON.stringify(offer.terms, big) ||
      active.cycle !== offer.cycle ||
      active.openedAt !== upper ||
      active.due !== dueAtTake(offer.terms, active.openedAt) ||
      active.clock.repayWindowMs !== s.repayWindowMs ||
      active.clock.graceMs !== s.graceMs ||
      active.clock.noticeMs !== s.noticeMs ||
      !valueIs(out.u, {
        lovelace: active.collateralLovelace + reserve,
        [this.policy + stateTokenName(id)]: 1n,
      })
    ) {
      failed.push("SM-T07");
    }
    const fee = protocolFee(s, offer.terms);
    if (
      fee > 0n &&
      !this.view.outputs.some(
        (u) =>
          u.output.address === s.treasuryAddress &&
          tagOf(u) === id &&
          quantityOf(u, unitOf(offer.terms.principal)) >= fee,
      )
    ) {
      failed.push("SM-T08");
    }
    return failed;
  }

  private payout(address: string, id: string, unit: string, amount: bigint, allowed: string[]) {
    return this.view.outputs.some(
      (u) =>
        u.output.address === address &&
        tagOf(u) === id &&
        quantityOf(u, unit) >= amount &&
        only(u, allowed),
    );
  }

  repay(before: Position): Ids {
    const failed: Ids = [];
    const d = before.datum;
    if (d.state !== "active" || d.due === null) return ["SM-R01"];
    const { id } = before;
    const { validFrom: lower, validTo: upper } = this.view;
    if (
      lower === null ||
      upper === null ||
      lower < d.due - d.clock.repayWindowMs ||
      upper > d.due + d.clock.graceMs
    ) {
      failed.push("SM-R02");
    }
    if (!this.mintIs({ [borrowerTokenName(id, d.cycle)]: -1n })) failed.push("SM-R03");
    const reserve = before.lovelace - d.collateralLovelace;
    const principal = unitOf(d.terms.principal);
    const state = this.policy + stateTokenName(id);
    const out = this.continuing(id);
    const { end } = d.terms;
    if (end.kind === "keepLending" && upper !== null && upper < end.until) {
      if (
        out?.d.state !== "offer" ||
        out.d.cycle !== d.cycle + 1 ||
        out.d.expiresAt !== end.until ||
        !valueIs(out.u, { lovelace: reserve, [state]: 1n, [principal]: d.terms.principalAmount })
      ) {
        failed.push("SM-R04");
      }
    } else if (d.terms.proceedsTo !== null) {
      const paid = this.payout(d.terms.proceedsTo, id, principal, d.terms.principalAmount, [
        principal,
      ]);
      if (
        !paid ||
        out?.d.state !== "ended" ||
        out.d.holds !== "nothing" ||
        !valueIs(out.u, { lovelace: reserve, [state]: 1n })
      ) {
        failed.push("SM-R05");
      }
    } else if (
      out?.d.state !== "ended" ||
      out.d.holds !== "proceeds" ||
      !valueIs(out.u, { lovelace: reserve, [state]: 1n, [principal]: d.terms.principalAmount })
    ) {
      failed.push("SM-R06");
    }
    const hash = stakeScript(this.deployment, id).hash;
    const abstain = this.view.certs.some(
      (c) => c.kind === "vote" && c.hash === hash && JSON.stringify(c.drep).includes("ABSTAIN"),
    );
    if (!abstain) failed.push("SM-R07");
    return failed;
  }

  claim(before: Position): Ids {
    const failed: Ids = [];
    const d = before.datum;
    const { validFrom: lower } = this.view;
    if (
      d.state !== "active" ||
      d.due === null ||
      lower === null ||
      lower < d.due + d.clock.graceMs
    ) {
      return ["SM-D01"];
    }
    const { id } = before;
    const reserve = before.lovelace - d.collateralLovelace;
    const state = this.policy + stateTokenName(id);
    const out = this.continuing(id);
    if (d.terms.proceedsTo === null) {
      if (
        !this.present(this.policy + lenderTokenName(id)) ||
        out?.d.state !== "ended" ||
        out.d.holds !== "collateral" ||
        !valueIs(out.u, { lovelace: d.collateralLovelace + reserve, [state]: 1n })
      ) {
        failed.push("SM-D02");
      }
    } else if (
      !this.payout(d.terms.proceedsTo, id, "lovelace", d.collateralLovelace, []) ||
      out?.d.state !== "ended" ||
      out.d.holds !== "nothing" ||
      !valueIs(out.u, { lovelace: reserve, [state]: 1n })
    ) {
      failed.push("SM-D03");
    }
    if (Object.keys(this.policyMint()).length > 0) failed.push("SM-D04");
    return failed;
  }

  notice(before: Position): Ids {
    const d = before.datum;
    if (d.state !== "active" || d.terms.end.kind !== "renewable" || d.due !== null) {
      return ["SM-N01"];
    }
    const failed: Ids = [];
    const { id } = before;
    const lender = this.present(this.policy + lenderTokenName(id));
    const borrower = this.present(this.policy + borrowerTokenName(id, d.cycle));
    if (!lender && !borrower) failed.push("SM-N02");
    const out = this.continuing(id);
    const upper = this.view.validTo;
    const expected: ActiveDatum | null = upper === null ? null : { ...d, due: noticeDue(d, upper) };
    if (
      out === null ||
      expected === null ||
      out.u.output.address !== before.address ||
      !valueIs(out.u, valueAt(this, before)) ||
      JSON.stringify(out.d, big) !== JSON.stringify(expected, big)
    ) {
      failed.push("SM-N03");
    }
    return failed;
  }

  setPayouts(before: Position): Ids {
    const failed: Ids = [];
    const { id } = before;
    if (!this.present(this.policy + lenderTokenName(id))) failed.push("SM-P01");
    const out = this.continuing(id);
    const same =
      out !== null &&
      out.u.output.address === before.address &&
      valueIs(out.u, valueAt(this, before)) &&
      JSON.stringify(
        { ...out.d, terms: { ...out.d.terms, rewardsTo: null, proceedsTo: null } },
        big,
      ) ===
        JSON.stringify(
          { ...before.datum, terms: { ...before.datum.terms, rewardsTo: null, proceedsTo: null } },
          big,
        );
    if (!same) failed.push("SM-P02");
    const payouts = out === null ? [] : [out.d.terms.rewardsTo, out.d.terms.proceedsTo];
    if (payouts.some((a) => a !== null && payoutProblem(a, this.policy) !== null)) {
      failed.push("SM-P03");
    }
    // SM-P04 (SEC-01): a dated Active changes its payouts only before the repay window opens.
    const d = before.datum;
    if (d.state === "active" && d.due !== null) {
      const upper = this.view.validTo;
      if (upper === null || upper > d.due - d.clock.repayWindowMs) failed.push("SM-P04");
    }
    return failed;
  }

  close(before: Position): Ids {
    const failed: Ids = [];
    const { id } = before;
    if (before.datum.state === "active") failed.push("SM-X01");
    if (
      !this.present(this.policy + lenderTokenName(id)) ||
      !this.mintIs({ [stateTokenName(id)]: -1n, [lenderTokenName(id)]: -1n }) ||
      this.loanOutputs().length > 0
    ) {
      failed.push("SM-X02");
    }
    const hash = stakeScript(this.deployment, id).hash;
    if (!this.view.certs.some((c) => c.kind === "deregister" && c.hash === hash)) {
      failed.push("SM-X03");
    }
    return failed;
  }

  /**
   * The stake script's rules (SM-S01 to SM-S09) for this position's certificates and withdrawal.
   * `datum` is the position as the transaction leaves or reads it.
   */
  stake(position: Position): Ids {
    const failed: Ids = [];
    const { id } = position;
    const { hash, rewardAddress } = stakeScript(this.deployment, id);
    const lender = this.policy + lenderTokenName(id);
    const active = [...this.view.outputs, ...this.view.refInputs]
      .filter((u) => quantityOf(u, this.policy + stateTokenName(id)) === 1n)
      .map(datumOf)
      .find((d): d is ActiveDatum => d?.state === "active");
    const currentBorrower =
      active === undefined ? null : this.policy + borrowerTokenName(id, active.cycle);
    const burnedBorrower = Object.entries(this.policyMint()).some(
      ([name, q]) => name.startsWith("02") && q < 0n,
    );
    for (const c of this.view.certs.filter((x) => x.hash === hash)) {
      const abstain = JSON.stringify(c.drep ?? "").includes("ABSTAIN");
      const voteOk =
        (currentBorrower !== null && this.present(currentBorrower)) || (abstain && burnedBorrower);
      if (c.kind === "register" && (this.view.mint[lender] ?? 0n) !== 1n) failed.push("SM-S01");
      if (c.kind === "pool" && !this.present(lender)) failed.push("SM-S02");
      if (c.kind === "vote" && !voteOk) failed.push(burnedBorrower ? "SM-S04" : "SM-S03");
      if (c.kind === "poolAndVote" && (!this.present(lender) || !voteOk)) failed.push("SM-S05");
      if (
        c.kind === "deregister" &&
        (!this.present(lender) || (this.view.mint[this.policy + stateTokenName(id)] ?? 0n) !== -1n)
      ) {
        failed.push("SM-S09");
      }
      if (c.kind === "other") failed.push("SM-S10");
    }
    const amount = this.view.withdrawals[rewardAddress];
    if (amount !== undefined) {
      const positionThere = [...this.view.inputs, ...this.view.refInputs].some(
        (u) => quantityOf(u, this.policy + stateTokenName(id)) === 1n,
      );
      const { rewardsTo } = position.datum.terms;
      if (rewardsTo === null && (!this.present(lender) || !positionThere)) failed.push("SM-S06");
      const s = this.settings();
      const min = s === null ? 0n : treasuryShareMin(amount, s.treasuryShareBps);
      if (
        rewardsTo !== null &&
        (!positionThere || !this.payout(rewardsTo, id, "lovelace", amount - min, []))
      ) {
        failed.push("SM-S07");
      }
      const treasuryPaid = this.view.outputs.some(
        (u) =>
          s !== null &&
          u.output.address === s.treasuryAddress &&
          tagOf(u) === hash &&
          lovelaceOf(u) >= min &&
          only(u, []),
      );
      if (s === null || (min > 0n && !treasuryPaid)) failed.push("SM-S08");
    }
    return failed;
  }
}

/** The value of a position as it was before the transaction. */
function valueAt(checker: Checker, before: Position): Record<string, bigint> {
  const value: Record<string, bigint> = {
    lovelace: before.lovelace,
    [checker.policy + stateTokenName(before.id)]: 1n,
  };
  if (before.principalHeld > 0n) value[unitOf(before.datum.terms.principal)] = before.principalHeld;
  return value;
}

/** JSON.stringify replacer for bigints. */
export const big = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? value.toString() : value;
