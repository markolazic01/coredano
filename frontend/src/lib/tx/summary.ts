// What a transaction will do, in plain words, shown before the wallet signs
// (QUALITY.md, Security rules: Frontend; spec/v1.md sections 7 and 10).
import type { AppConfig, OfferRow, PositionView } from "../api/schemas";
import {
  formatAda,
  formatToken,
  formatWhen,
  formatWhole,
  shortAddress,
} from "../format";
import { ratioText, treasuryShare } from "../loan";
import type { Side } from "../position";
import { END_TEXT, termWords } from "../terms";
import type { DRepChoice, NewTerms } from "./builders";

export type TxAction =
  | {
      kind: "create";
      terms: NewTerms;
      expiresAt: number;
      pool: string;
      poolLabel: string;
    }
  | {
      kind: "take";
      offer: OfferRow;
      /** null: the default, abstain (spec 7, Borrow) */
      drep: DRepChoice | null;
    }
  | { kind: "repay"; position: PositionView }
  | { kind: "claim"; position: PositionView }
  | { kind: "giveNotice"; position: PositionView; as: Side }
  | {
      kind: "setPayouts";
      position: PositionView;
      rewardsTo: string | null;
      proceedsTo: string | null;
    }
  | { kind: "close"; position: PositionView }
  | { kind: "withdraw"; position: PositionView }
  | {
      kind: "changePool";
      position: PositionView;
      pool: string;
      poolLabel: string;
    }
  | { kind: "changeVote"; position: PositionView; drep: DRepChoice }
  | {
      kind: "transfer";
      position: PositionView;
      side: Side;
      unit: string;
      to: string;
    };

export type TxKind = TxAction["kind"];

export const TX_KINDS: readonly TxKind[] = [
  "create",
  "take",
  "repay",
  "claim",
  "giveNotice",
  "setPayouts",
  "close",
  "withdraw",
  "changePool",
  "changeVote",
  "transfer",
];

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
  /** the raw facts behind "Details": amounts, addresses */
  lines: { label: string; value: string }[];
  /** the repay window this transaction opens, for the calendar */
  repayWindow: { from: number; to: number } | null;
  /** a warning shown above the sign button */
  warning: string | null;
}

/** "Abstain", "No confidence", "drep1…". */
export function drepText(d: DRepChoice | null): string {
  if (d === null) return "Abstain";
  switch (d.kind) {
    case "abstain":
      return "Abstain";
    case "noConfidence":
      return "No confidence";
    case "drep":
      return shortAddress(d.id);
  }
}

/** The repay window a loan taken now would have (spec 12.6: due = opened_at + term). */
export function windowAtTake(
  openedAt: number,
  termMs: number,
  clock: { repayWindowMs: number; graceMs: number },
): { due: number; from: number; to: number } {
  const due = openedAt + termMs;
  return { due, from: due - clock.repayWindowMs, to: due + clock.graceMs };
}

const payoutText = (a: string | null, follow: string) =>
  a === null ? follow : shortAddress(a);

export interface SummaryCtx {
  now: number;
  /** the wallet's address, when connected */
  address: string | null;
}

export function describeTx(
  action: TxAction,
  config: AppConfig,
  ctx: SummaryCtx,
): TxSummary {
  const { decimals, ticker } = config.principal;
  const dayMs = config.dayMs;
  const tok = (n: bigint) => formatToken(n, decimals, ticker);
  const ada = (l: bigint) => `${formatWhole(l, 6)} ADA`;
  const when = (t: number) => formatWhen(t, dayMs);
  const base = {
    doneSub: null,
    repayWindow: null,
    warning: null,
  };
  switch (action.kind) {
    case "create": {
      const t = action.terms;
      const end =
        t.end.kind === "payBack"
          ? "At the end of the term you get it back, or the ADA if the borrower doesn't repay."
          : t.end.kind === "keepLending"
            ? `When it is repaid before ${when(t.end.until)}, it is lent again at the price of that day.`
            : "It renews with the same borrower every term until either side gives notice.";
      return {
        ...base,
        title: `Post offer · ${tok(t.principalAmount)}`,
        sentences: [
          `Lend ${tok(t.principalAmount)} for ${termWords(t.termMs, dayMs)}. A borrower locks ADA worth ${ratioText(t.ratioBps)} of it at the published price.`,
          "The locked ADA's staking rewards come to you (90%; 10% to the protocol).",
          end,
          `You can close the offer any time before someone borrows. It is open until ${when(action.expiresAt)}.`,
        ],
        walletHint: `Check your wallet. You'll see ${tok(t.principalAmount)} and a 2 ADA stake deposit sent to the YieldLoan contract.`,
        doneText: "Offer live. Waiting for a borrower.",
        lines: [
          { label: "You lend", value: tok(t.principalAmount) },
          { label: "Collateral", value: ratioText(t.ratioBps) },
          { label: "Term", value: termWords(t.termMs, dayMs) },
          {
            label: "End of term",
            value:
              t.end.kind === "keepLending"
                ? `Keep lending until ${when(t.end.until)}`
                : END_TEXT[t.end.kind],
          },
          {
            label: "Least ADA locked",
            value: formatAda(t.minCollateralLovelace),
          },
          { label: "Stake pool", value: action.poolLabel },
          {
            label: "Rewards go to",
            value: payoutText(t.rewardsTo, "whoever holds the lender token"),
          },
          {
            label: "Repayments go to",
            value: payoutText(t.proceedsTo, "whoever holds the lender token"),
          },
          { label: "Offer open until", value: when(action.expiresAt) },
          {
            label: "Held by",
            value: shortAddress(config.deployment.loan.address),
          },
        ],
      };
    }
    case "take": {
      const o = action.offer;
      const lock = o.quote ? ada(o.quote.collateralLovelace) : "ADA";
      const get = tok(o.terms.principalAmount);
      const clock = {
        repayWindowMs: config.settings.repayWindowMs,
        graceMs: config.settings.graceMs,
      };
      const renewable = o.terms.end.kind === "renewable";
      const w = windowAtTake(ctx.now, o.terms.termMs, clock);
      const repay = renewable
        ? `you repay ${get} after either side gives notice`
        : `you repay ${get} by ${when(w.due)}`;
      return {
        ...base,
        title: `Borrow ${get}`,
        sentences: [
          `You lock ${lock} · you get ${get} · ${repay} · no interest · no liquidation · your ADA keeps your vote · miss the date and the ADA goes to the lender.`,
          renewable
            ? `It renews every ${termWords(o.terms.termMs, dayMs)} with no transaction. Once notice is given, repay in the window before the period end.`
            : `Repayment is open from ${when(w.from)} to ${when(w.to)}. There is no early repayment.`,
          "While it is locked, your ADA's staking rewards go to the lender.",
        ],
        walletHint: `Check your wallet. You'll see ${lock} locked and ${get} coming to you.`,
        doneText: renewable
          ? `Loan open. It renews every ${termWords(o.terms.termMs, dayMs)} until someone gives notice.`
          : `Loan open. Repay ${get} between ${when(w.from)} and ${when(w.to)}.`,
        doneSub:
          "Your borrower token is in your wallet: it is your side of the loan.",
        lines: [
          {
            label: "You lock",
            value: o.quote
              ? formatAda(o.quote.collateralLovelace)
              : "priced at signing",
          },
          { label: "You get", value: get },
          { label: "You repay", value: get },
          ...(renewable
            ? [
                {
                  label: "Renews every",
                  value: termWords(o.terms.termMs, dayMs),
                },
              ]
            : [
                {
                  label: "Repay window",
                  value: `${when(w.from)} – ${when(w.to)}`,
                },
              ]),
          { label: "Your vote", value: drepText(action.drep) },
          { label: "Price", value: "published by the protocol" },
          { label: "Fee", value: "none" },
          {
            label: "Held by",
            value: shortAddress(config.deployment.loan.address),
          },
        ],
        repayWindow: renewable ? null : { from: w.from, to: w.to },
      };
    }
    case "repay": {
      const p = action.position;
      const amt = tok(p.terms.principalAmount);
      const back =
        p.collateralLovelace === null ? "your ADA" : ada(p.collateralLovelace);
      const repost =
        p.terms.end.kind === "keepLending" && ctx.now < p.terms.end.until;
      return {
        ...base,
        title: `Repay ${amt}`,
        sentences: [
          `Pay back ${amt}, get your ${back} back.`,
          "Your vote delegation for this loan is reset to Abstain; the borrower token is burned.",
          repost
            ? "The lender keeps lending: the money goes back on offer for the next borrower."
            : "The loan ends.",
        ],
        walletHint: `Check your wallet. You'll see ${amt} paid and ${back} coming back.`,
        doneText: `Repaid. ${back} is back in your wallet.`,
        lines: [
          { label: "You pay", value: amt },
          { label: "You get back", value: back },
          {
            label: "Window closes",
            value: p.claimFrom === null ? "—" : when(p.claimFrom),
          },
        ],
      };
    }
    case "claim": {
      const p = action.position;
      const amount =
        p.collateralLovelace === null ? "the ADA" : ada(p.collateralLovelace);
      const to = p.terms.proceedsTo;
      return {
        ...base,
        title: `Claim ${amount}`,
        sentences: [
          `Not repaid by ${p.claimFrom === null ? "the end of grace" : when(p.claimFrom)}. Claim ${amount}.`,
          to === null
            ? "It stays at the position until you close it, with the reserve and the last rewards."
            : `It goes to the payout address ${shortAddress(to)}.`,
          "The borrower keeps the borrowed money; their token no longer does anything.",
        ],
        walletHint:
          "Check your wallet. You'll see the claim; nothing leaves your wallet but the fee.",
        doneText:
          to === null
            ? "Claimed. Close the position to collect."
            : "Claimed. The ADA went to the payout address.",
        lines: [
          { label: "Claim", value: amount },
          {
            label: "Goes to",
            value:
              to === null
                ? "the position (close to collect)"
                : shortAddress(to),
          },
        ],
      };
    }
    case "giveNotice": {
      const p = action.position;
      return {
        ...base,
        title: "Give notice",
        sentences: [
          "End this renewable loan at the next period end it can still reach.",
          `The due date is set at least ${termWords(p.clock?.noticeMs ?? config.settings.noticeMs, dayMs)} from now. Then the borrower repays in the window before it, or the lender may claim after the grace.`,
          "Notice can be given once, by either side.",
        ],
        walletHint: "Check your wallet. Nothing is paid but the network fee.",
        doneText: "Notice given. The due date is set.",
        lines: [
          {
            label: "As",
            value:
              action.as === "lender" ? "the lender side" : "the borrower side",
          },
          { label: "Term", value: termWords(p.terms.termMs, dayMs) },
        ],
      };
    }
    case "setPayouts": {
      return {
        ...base,
        title: "Change payouts",
        sentences: [
          `Rewards go to ${payoutText(action.rewardsTo, "whoever holds the lender token")}.`,
          `Repayments and claimed ADA go to ${payoutText(action.proceedsTo, "whoever holds the lender token")}.`,
          "A custom address keeps getting paid even if you sell the lender token, until the new holder changes it.",
        ],
        walletHint: "Check your wallet. Nothing is paid but the network fee.",
        doneText: "Payouts changed.",
        lines: [
          {
            label: "Rewards to",
            value: payoutText(action.rewardsTo, "lender token holder"),
          },
          {
            label: "Repayments to",
            value: payoutText(action.proceedsTo, "lender token holder"),
          },
        ],
      };
    }
    case "close": {
      const p = action.position;
      const what =
        p.holds === "proceeds"
          ? tok(p.value.principal)
          : p.holds === "collateral"
            ? ada(p.value.lovelace - p.reserveLovelace)
            : p.state === "offer"
              ? tok(p.value.principal)
              : null;
      const share = treasuryShare(
        p.stake.withdrawableLovelace,
        config.settings.treasuryShareBps,
      );
      return {
        ...base,
        title: p.state === "offer" ? "Close offer" : "Close position",
        sentences: [
          what === null
            ? `Take back the ${ada(p.reserveLovelace)} reserve.`
            : `Take back ${what} and the ${ada(p.reserveLovelace)} reserve.`,
          p.stake.withdrawableLovelace > 0n
            ? `The last rewards (${formatAda(p.stake.withdrawableLovelace)}) are withdrawn; ${formatAda(share)} goes to the protocol.`
            : "No rewards are left to withdraw.",
          "The 2 ADA stake deposit comes back; the lender token is burned.",
        ],
        walletHint:
          "Check your wallet. You'll see everything at the position coming to you.",
        doneText: "Closed. Everything is in your wallet.",
        lines: [
          ...(what === null ? [] : [{ label: "You get", value: what }]),
          { label: "Reserve", value: formatAda(p.reserveLovelace) },
          { label: "Rewards", value: formatAda(p.stake.withdrawableLovelace) },
          { label: "Stake deposit", value: "2 ADA back" },
        ],
        warning:
          p.state === "ended" && p.stake.withdrawableLovelace === 0n
            ? "Rewards can still land for about two epochs after the ADA left. Waiting a little may pay more."
            : null,
      };
    }
    case "withdraw": {
      const p = action.position;
      const amount = p.stake.withdrawableLovelace;
      const share = treasuryShare(amount, config.settings.treasuryShareBps);
      const net = amount > share ? amount - share : 0n;
      const to = p.terms.rewardsTo;
      return {
        ...base,
        title: `Withdraw ${formatAda(amount)}`,
        sentences: [
          `Withdraw ${formatAda(amount)} of staking rewards.`,
          `${formatAda(share)} goes to the protocol treasury (10%, at least 1 ADA); ${formatAda(net)} to ${to === null ? "you" : shortAddress(to)}.`,
        ],
        walletHint: `Check your wallet. You'll see ${formatAda(net)} coming in.`,
        doneText: "Rewards withdrawn.",
        lines: [
          { label: "Rewards", value: formatAda(amount) },
          { label: "Protocol share", value: formatAda(share) },
          {
            label: "To",
            value: to === null ? "your wallet" : shortAddress(to),
          },
        ],
        warning:
          amount < 10n * 1_000_000n
            ? "Small withdrawal: the protocol share is at least 1 ADA, so you may get little."
            : null,
      };
    }
    case "changePool":
      return {
        ...base,
        title: "Change stake pool",
        sentences: [
          `Stake the locked ADA with ${action.poolLabel}.`,
          "Rewards from the new pool start after about two epochs.",
        ],
        walletHint: "Check your wallet. Nothing is paid but the network fee.",
        doneText: "Stake pool changed.",
        lines: [{ label: "Pool", value: action.poolLabel }],
      };
    case "changeVote":
      return {
        ...base,
        title: "Change vote",
        sentences: [
          `Your locked ADA votes through: ${drepText(action.drep)}.`,
          "Only the borrower side chooses the vote.",
        ],
        walletHint: "Check your wallet. Nothing is paid but the network fee.",
        doneText: "Vote changed.",
        lines: [{ label: "DRep", value: drepText(action.drep) }],
      };
    case "transfer": {
      const p = action.position;
      const custom =
        action.side === "lender" &&
        (p.terms.rewardsTo !== null || p.terms.proceedsTo !== null);
      return {
        ...base,
        title: `Transfer the ${action.side} token`,
        sentences: [
          `Send your ${action.side} token to ${shortAddress(action.to)}.`,
          `The new holder gets the ${action.side} side at once: ${
            action.side === "lender"
              ? "the rewards, the repayment or the ADA, and every lender action"
              : "the right to repay and get the ADA back, and the vote"
          }.`,
          "Sending to a wrong address is permanent.",
        ],
        walletHint: "Check your wallet. You'll see one token leaving.",
        doneText: "Token sent.",
        lines: [
          { label: "To", value: action.to },
          { label: "Token", value: shortAddress(action.unit) },
        ],
        warning: custom
          ? "This position has a custom payout address. It keeps paying the old address until the new holder changes it."
          : null,
      };
    }
  }
}
