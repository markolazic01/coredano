// What a transaction will do, in plain words, shown before the wallet signs
// (QUALITY.md, Security rules: Frontend).
import type { AppConfig, LoanView, OfferView } from "../api/schemas";
import {
  formatAda,
  formatDate,
  formatTerm,
  formatToken,
  shortAddress,
} from "../format";
import type { NewOfferTerms } from "./builders";

export type TxAction =
  | { kind: "acceptOffer"; offer: OfferView }
  | { kind: "createOffer"; terms: NewOfferTerms; expiresAt: number }
  | { kind: "cancelOffer"; offer: OfferView }
  | { kind: "repay"; loan: LoanView }
  | { kind: "claimDefault"; loan: LoanView };

export interface TxSummary {
  title: string;
  lines: { label: string; value: string }[];
}

const YEAR_MS = 31_536_000_000n;

/** spec/yieldloan.md, Fee: ceil(P * (fixed * Y + perYear * T) / (1_000_000 * Y)). */
export function protocolFee(
  principal: bigint,
  durationMs: number,
  params: { feeFixedPpm: number; feePerYearPpm: number },
): bigint {
  const num =
    principal *
    (BigInt(params.feeFixedPpm) * YEAR_MS +
      BigInt(params.feePerYearPpm) * BigInt(durationMs));
  const den = 1_000_000n * YEAR_MS;
  return (num + den - 1n) / den;
}

function stakeLabel(stake: OfferView["lender"]["stake"]): string {
  return `${stake.type} ${shortAddress(stake.hash)}`;
}

export function describeTx(
  action: TxAction,
  config: AppConfig,
  ctx: { now: number; walletStake: string | undefined },
): TxSummary {
  const tok = (n: bigint) =>
    formatToken(n, config.principal.decimals, config.principal.ticker);
  const contract = {
    label: "Held by",
    value: `YieldLoan contract ${shortAddress(config.yieldloan.address)}`,
  };
  switch (action.kind) {
    case "acceptOffer": {
      const o = action.offer;
      const fee = protocolFee(o.principalAmount, o.durationMs, config.params);
      return {
        title: "Borrow",
        lines: [
          { label: "You lock", value: formatAda(o.collateralLovelace) },
          { label: "You get", value: tok(o.principalAmount - fee) },
          { label: "Protocol fee", value: tok(fee) },
          { label: "You repay", value: tok(o.repayAmount) },
          // spec/yieldloan.md, Time: maturity = opened_at + duration; opened_at is the
          // validity upper bound, minutes after now, so the dates are right to the day.
          {
            label: "Repay from",
            value: formatDate(
              ctx.now + o.durationMs - config.params.repayWindowMs,
            ),
          },
          {
            label: "Repay before",
            value: formatDate(ctx.now + o.durationMs + config.params.graceMs),
          },
          {
            label: "Staking rewards go to",
            value: `the lender (${stakeLabel(o.lender.stake)})`,
          },
          contract,
        ],
      };
    }
    case "createOffer": {
      const t = action.terms;
      return {
        title: "Offer a loan",
        lines: [
          { label: "You lend", value: tok(t.principalAmount) },
          { label: "Borrower locks", value: formatAda(t.collateralLovelace) },
          { label: "You get back", value: tok(t.repayAmount) },
          { label: "Term", value: formatTerm(t.durationMs) },
          {
            label: "Rewards go to",
            value: ctx.walletStake
              ? shortAddress(ctx.walletStake)
              : "your wallet",
          },
          { label: "Offer open until", value: formatDate(action.expiresAt) },
          contract,
        ],
      };
    }
    case "cancelOffer":
      return {
        title: "Cancel offer",
        lines: [
          {
            label: "You get back",
            value: `${tok(action.offer.principalAmount)} and the offer's ADA reserve`,
          },
        ],
      };
    case "repay": {
      const l = action.loan;
      return {
        title: "Repay",
        lines: [
          { label: "You pay", value: tok(l.repayAmount) },
          { label: "To", value: shortAddress(l.lender.address) },
          { label: "You get back", value: formatAda(l.collateralLovelace) },
        ],
      };
    }
    case "claimDefault": {
      const l = action.loan;
      return {
        title: "Claim the ADA",
        lines: [
          {
            label: "The loan was not repaid by",
            value: formatDate(l.defaultFrom),
          },
          {
            label: "You get",
            value: `${formatAda(l.collateralLovelace)} and the offer's ADA reserve`,
          },
          { label: "To", value: shortAddress(l.lender.address) },
        ],
      };
    }
  }
}
