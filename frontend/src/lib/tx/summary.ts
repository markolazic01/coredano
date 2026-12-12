// What a transaction will do, in plain words, shown before the wallet signs
// (QUALITY.md, Security rules: Frontend; UX_SPEC.md section 7).
import type { AppConfig, LoanView, OfferView } from "../api/schemas";
import {
  formatAda,
  formatDate,
  formatDateRange,
  formatWindow,
  formatToken,
  formatWhole,
  shortAddress,
} from "../format";
import { termWords } from "../terms";
import type { NewOfferTerms } from "./builders";

export type TxAction =
  | { kind: "acceptOffer"; offer: OfferView }
  | { kind: "createOffer"; terms: NewOfferTerms; expiresAt: number }
  | { kind: "cancelOffer"; offer: OfferView }
  | { kind: "repay"; loan: LoanView }
  | { kind: "claimDefault"; loan: LoanView };

export interface TxSummary {
  /** sheet title and the sign button: "Borrow 500 tUSDC" */
  title: string;
  /** plain sentences, in order */
  sentences: string[];
  /** stepper step 2: what the wallet will show */
  walletHint: string;
  /** the success headline, only once indexed */
  doneText: string;
  /** the line under it */
  doneSub: string | null;
  /** the raw facts behind "Details": amounts, addresses, fee */
  lines: { label: string; value: string }[];
  /** the repay window this transaction sets or uses, for the calendar */
  repayWindow: { from: number; to: number } | null;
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

/** spec/yieldloan.md, Time: maturity = opened_at + duration; the window ends at default_from. */
export function repayWindowFor(
  openedAt: number,
  durationMs: number,
  params: { repayWindowMs: number; graceMs: number },
): { from: number; to: number } {
  const maturity = openedAt + durationMs;
  return {
    from: maturity - params.repayWindowMs,
    to: maturity + params.graceMs,
  };
}

export function describeTx(
  action: TxAction,
  config: AppConfig,
  ctx: { now: number; walletStake: string | undefined },
): TxSummary {
  const { decimals, ticker } = config.principal;
  const tok = (n: bigint) => formatToken(n, decimals, ticker);
  const ada = (l: bigint) => `${formatWhole(l, 6)} ADA`;
  const contract = {
    label: "Held by",
    value: `YieldLoan contract ${shortAddress(config.yieldloan.address)}`,
  };
  switch (action.kind) {
    case "acceptOffer": {
      const o = action.offer;
      const fee = protocolFee(o.principalAmount, o.durationMs, config.params);
      const w = repayWindowFor(ctx.now, o.durationMs, config.params);
      return {
        title: `Borrow ${tok(o.principalAmount)}`,
        sentences: [
          `Lock ${ada(o.collateralLovelace)}. It stays staked; its rewards pay your lender. Nobody can sell it.`,
          `Repay exactly ${tok(o.repayAmount)} ${formatWindow(w.from, w.to)}.`,
          "Miss it and the lender keeps the ADA. No liquidation, ever. We'll remind you.",
        ],
        walletHint: `Check your wallet. You'll see ${ada(o.collateralLovelace)} locked.`,
        doneText: `Done! ${tok(o.principalAmount - fee)} is in your wallet.`,
        doneSub: `Repay by ${formatDate(w.to)}.`,
        lines: [
          { label: "You lock", value: formatAda(o.collateralLovelace) },
          { label: "You get", value: tok(o.principalAmount - fee) },
          { label: "Protocol fee", value: tok(fee) },
          { label: "You repay", value: tok(o.repayAmount) },
          { label: "Repay window", value: formatDateRange(w.from, w.to) },
          {
            label: "Staking rewards go to",
            value: `the lender (${stakeLabel(o.lender.stake)})`,
          },
          contract,
        ],
        repayWindow: w,
      };
    }
    case "createOffer": {
      const t = action.terms;
      return {
        title: `Post offer · ${tok(t.principalAmount)}`,
        sentences: [
          `Lend ${tok(t.principalAmount)} for ${termWords(t.durationMs)}. A borrower locks ${ada(t.collateralLovelace)}; its staking rewards come to you.`,
          `You get back ${tok(t.repayAmount)}, or the ADA if the borrower doesn't repay.`,
          `Cancel any time before someone borrows. The offer is open until ${formatDate(action.expiresAt)}.`,
        ],
        walletHint: `Check your wallet. You'll see ${tok(t.principalAmount)} sent to the YieldLoan contract.`,
        doneText: "Offer live. You'll get paid when someone borrows.",
        doneSub: null,
        lines: [
          { label: "You lend", value: tok(t.principalAmount) },
          { label: "Borrower locks", value: formatAda(t.collateralLovelace) },
          { label: "You get back", value: tok(t.repayAmount) },
          { label: "Term", value: termWords(t.durationMs) },
          {
            label: "Rewards go to",
            value: ctx.walletStake
              ? shortAddress(ctx.walletStake)
              : "your wallet",
          },
          { label: "Offer open until", value: formatDate(action.expiresAt) },
          contract,
        ],
        repayWindow: null,
      };
    }
    case "cancelOffer": {
      const p = tok(action.offer.principalAmount);
      return {
        title: `Withdraw ${p}`,
        sentences: [
          `Withdraw ${p}? It comes back to your wallet with the offer's ADA reserve.`,
        ],
        walletHint: `Check your wallet. You'll see ${p} coming back.`,
        doneText: `Offer withdrawn. ${p} is back in your wallet.`,
        doneSub: null,
        lines: [
          {
            label: "You get back",
            value: `${p} and the offer's ADA reserve`,
          },
        ],
        repayWindow: null,
      };
    }
    case "repay": {
      const l = action.loan;
      return {
        title: `Repay ${tok(l.repayAmount)}`,
        sentences: [
          `Pay back ${tok(l.repayAmount)}, get your ${ada(l.collateralLovelace)} back.`,
        ],
        walletHint: `Check your wallet. You'll see ${tok(l.repayAmount)} paid.`,
        doneText: `Repaid. ${ada(l.collateralLovelace)} is back in your wallet.`,
        doneSub: null,
        lines: [
          { label: "You pay", value: tok(l.repayAmount) },
          { label: "To", value: shortAddress(l.lender.address) },
          { label: "You get back", value: formatAda(l.collateralLovelace) },
        ],
        repayWindow: null,
      };
    }
    case "claimDefault": {
      const l = action.loan;
      return {
        title: `Claim ${ada(l.collateralLovelace)}`,
        sentences: [
          `Not repaid by ${formatDate(l.defaultFrom)}. You can claim ${ada(l.collateralLovelace)}.`,
        ],
        walletHint: `Check your wallet. You'll see ${ada(l.collateralLovelace)} coming to you.`,
        doneText: "Claimed. The ADA is yours.",
        doneSub: null,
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
        repayWindow: null,
      };
    }
  }
}
