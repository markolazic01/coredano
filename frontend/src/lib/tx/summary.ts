// What a transaction will do, in plain words, shown before the wallet signs
// (QUALITY.md, Security rules: Frontend; spec/v1.md sections 7 and 10).
import type { AppConfig, OfferRow, PositionView } from "../api/schemas";
import {
  formatAda,
  formatSpan,
  formatToken,
  formatWhen,
  formatWhole,
  shortAddress,
} from "../format";
import { ratioText, treasuryShare } from "../loan";
import { noticeDue, type Side } from "../position";
import { END_TEXT, termWords } from "../terms";
import type { NewTerms } from "./builders";

export type TxAction =
  | {
      kind: "create";
      terms: NewTerms;
      expiresAt: number;
      /** the protocol's default pool; the app has no pool picker (owner decision, 12 Dec) */
      pool: string;
    }
  | {
      kind: "take";
      offer: OfferRow;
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
  "transfer",
];

/** One fact of a summary: a 1-3 word label, a value with its unit, an optional tip. */
export interface SummaryRow {
  label: string;
  value: string;
  tip?: string;
}

export interface TxSummary {
  /** sheet title and the sign button: "Borrow 500 tUSDC" */
  title: string;
  /** the facts before signing, as label / value rows (about six at most; owner decision, 12 Dec) */
  rows: SummaryRow[];
  /** stepper step 2: what the wallet will show */
  walletHint: string;
  /** the success headline (and toast), only once indexed: one short line */
  doneText: string;
  /** the facts under it */
  doneRows: SummaryRow[];
  /** the raw facts behind "Details": amounts, addresses */
  lines: SummaryRow[];
  /** the repay window this transaction opens, for the calendar */
  repayWindow: { from: number; to: number } | null;
  /** one short warning line that protects money, shown above the sign button */
  warning: string | null;
  /** its details, in a tip */
  warningTip: string | null;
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

const HOLDER = "Lender token holder";
const payoutText = (a: string | null) =>
  a === null ? HOLDER : shortAddress(a);

/** Spec 6: the lender side's share of rewards, "90% of rewards". */
export const lenderShareText = (treasuryShareBps: number): string =>
  `${String(100 - treasuryShareBps / 100)}% of rewards`;

export interface SummaryCtx {
  now: number;
  /** the wallet's address, when connected */
  address: string | null;
  /**
   * The built transaction's upper bound, once known (QA-2, QA-3). A Take opens the loan at it
   * (`opened_at`), and GiveNotice counts the notice from it, so the done text and the toast use
   * the chain's dates; before building, `now` stands in and the times are "about".
   */
  validTo?: number | null;
}

const MISS_WINDOW = "Miss the window and the ADA goes to the lender.";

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
  const span = (a: number, b: number) => formatSpan(a, b, dayMs);
  const heldBy = {
    label: "Held by",
    value: shortAddress(config.deployment.loan.address),
  };
  const base = {
    doneRows: [],
    repayWindow: null,
    warning: null,
    warningTip: null,
  };
  switch (action.kind) {
    case "create": {
      const t = action.terms;
      const endValue =
        t.end.kind === "keepLending"
          ? `Keep lending until ${when(t.end.until)}`
          : END_TEXT[t.end.kind];
      const endTip =
        t.end.kind === "payBack"
          ? "The borrower repays and the loan ends. If not, you get the ADA."
          : t.end.kind === "keepLending"
            ? `Each repayment before ${when(t.end.until)} goes back on offer, at that day's price.`
            : "Renews each term with the same borrower until either side gives notice.";
      return {
        ...base,
        title: `Post offer · ${tok(t.principalAmount)}`,
        rows: [
          { label: "You lend", value: tok(t.principalAmount) },
          { label: "Term", value: termWords(t.termMs, dayMs) },
          {
            label: "Collateral",
            value: ratioText(t.ratioBps),
            tip: "The borrower locks ADA worth this much of the loan, at the published price when they borrow.",
          },
          { label: "End of term", value: endValue, tip: endTip },
          {
            label: "Open until",
            value: when(action.expiresAt),
            tip: "Close it any time before someone borrows.",
          },
        ],
        walletHint: `Check your wallet: ${tok(t.principalAmount)} and a 2 ADA stake deposit go to YieldLoan.`,
        doneText: "Offer live. Waiting for a borrower.",
        doneRows: [
          { label: "Offer", value: tok(t.principalAmount) },
          { label: "Open until", value: when(action.expiresAt) },
        ],
        lines: [
          {
            label: "Your share",
            value: lenderShareText(config.settings.treasuryShareBps),
          },
          {
            label: "Least ADA locked",
            value: formatAda(t.minCollateralLovelace),
          },
          { label: "Rewards to", value: payoutText(t.rewardsTo) },
          { label: "Repayments to", value: payoutText(t.proceedsTo) },
          { label: "Stake deposit", value: "2 ADA, back on close" },
          heldBy,
        ],
      };
    }
    case "take": {
      const o = action.offer;
      const lock = o.quote ? ada(o.quote.collateralLovelace) : "Set at signing";
      const get = tok(o.terms.principalAmount);
      const clock = {
        repayWindowMs: config.settings.repayWindowMs,
        graceMs: config.settings.graceMs,
      };
      const renewable = o.terms.end.kind === "renewable";
      const opened = ctx.validTo ?? null;
      const w = windowAtTake(opened ?? ctx.now, o.terms.termMs, clock);
      const term = termWords(o.terms.termMs, dayMs);
      // Before signing the loan's opening time is not known yet (QA-2): the tip says so.
      const windowTip =
        opened === null
          ? "No early repayment. The window counts from the moment the chain opens the loan, so it may shift slightly."
          : "No early repayment. Grace included: after it the lender may claim the ADA.";
      const timing: SummaryRow = renewable
        ? {
            label: "Renews every",
            value: term,
            tip: "No transaction is needed to renew. Once either side gives notice, repay in the window before that period ends.",
          }
        : { label: "Repay window", value: span(w.from, w.to), tip: windowTip };
      return {
        ...base,
        title: `Borrow ${get}`,
        rows: [
          { label: "You lock", value: lock },
          { label: "You get", value: get },
          { label: "You repay", value: get },
          timing,
          { label: "Interest", value: "None" },
          {
            label: "Liquidation",
            value: "None",
            tip: "Nothing is sold if ADA falls. While locked, your ADA's staking rewards go to the lender.",
          },
        ],
        warning: MISS_WINDOW,
        warningTip:
          "After the grace period the lender may claim the ADA. You keep the tUSDC.",
        walletHint: `Check your wallet: ${lock} locked, ${get} to you.`,
        doneText: "Loan open.",
        doneRows: [
          { label: "You repay", value: get },
          timing,
          {
            label: "Borrower token",
            value: "In your wallet",
            tip: "It is your side of the loan: whoever holds it can repay and get the ADA back.",
          },
        ],
        lines: [
          {
            label: "Price",
            value: "Published by the protocol",
          },
          { label: "Fee", value: "None" },
          heldBy,
        ],
        repayWindow: renewable ? null : { from: w.from, to: w.to },
      };
    }
    case "repay": {
      const p = action.position;
      const amt = tok(p.terms.principalAmount);
      const back =
        p.collateralLovelace === null ? "Your ADA" : ada(p.collateralLovelace);
      const repost =
        p.terms.end.kind === "keepLending" && ctx.now < p.terms.end.until;
      return {
        ...base,
        title: `Repay ${amt}`,
        rows: [
          { label: "You pay", value: amt },
          { label: "You get back", value: back },
          {
            label: "Then",
            value: repost ? "Back on offer" : "Loan ends",
            tip: repost
              ? "The lender keeps lending: the money goes back on offer for the next borrower. Your borrower token is burned."
              : "Your borrower token is burned.",
          },
        ],
        walletHint: `Check your wallet: ${amt} paid, ${back} back.`,
        doneText: "Repaid.",
        doneRows: [{ label: "Back in wallet", value: back }],
        lines: [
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
      const goesTo: SummaryRow =
        to === null
          ? {
              label: "Goes to",
              value: "Held for you",
              tip: "Kept at the loan until you collect it with Close, together with the reserve and the last rewards.",
            }
          : { label: "Goes to", value: shortAddress(to) };
      return {
        ...base,
        title: `Claim ${amount}`,
        rows: [
          { label: "You claim", value: amount },
          {
            label: "Not repaid by",
            value: p.claimFrom === null ? "End of grace" : when(p.claimFrom),
            tip: "The borrower keeps the borrowed money; their token no longer does anything.",
          },
          goesTo,
        ],
        walletHint: "Check your wallet: only the network fee leaves it.",
        doneText: "Claimed.",
        doneRows: [
          to === null
            ? { label: "Next", value: "Close to collect" }
            : { label: "Sent to", value: shortAddress(to) },
        ],
        lines: [],
      };
    }
    case "giveNotice": {
      const p = action.position;
      const noticeMs = p.clock?.noticeMs ?? config.settings.noticeMs;
      // QA-3 (SM-N03): the first period end at or after the upper bound plus the notice.
      const upper = ctx.validTo ?? ctx.now;
      const due = noticeDue(
        p.openedAt ?? upper,
        p.terms.termMs,
        noticeMs,
        upper,
      );
      const exact = (ctx.validTo ?? null) !== null;
      return {
        ...base,
        title: "Give notice",
        rows: [
          {
            label: "Repay by",
            value: when(due),
            tip: exact
              ? "The borrower repays in the window before it, or the lender may claim after the grace period."
              : "The next period end notice can still reach, counted from when the chain includes it. The borrower repays in the window before it, or the lender may claim after the grace period.",
          },
          {
            label: "Given as",
            value: action.as === "lender" ? "Lender" : "Borrower",
            tip: "Either side can give notice, once.",
          },
          { label: "Term", value: termWords(p.terms.termMs, dayMs) },
        ],
        walletHint: "Check your wallet: only the network fee leaves it.",
        doneText: "Notice given.",
        doneRows: [{ label: "Repay by", value: when(due) }],
        lines: [],
      };
    }
    case "setPayouts": {
      return {
        ...base,
        title: "Change payouts",
        rows: [
          {
            label: "Rewards to",
            value: payoutText(action.rewardsTo),
            tip: "A custom address keeps getting paid even if you sell the lender token, until the new holder changes it.",
          },
          {
            label: "Repayments to",
            value: payoutText(action.proceedsTo),
            tip: "Repayments and claimed ADA.",
          },
        ],
        walletHint: "Check your wallet: only the network fee leaves it.",
        doneText: "Payouts changed.",
        lines: [],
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
      const late = p.state === "ended" && p.stake.withdrawableLovelace === 0n;
      return {
        ...base,
        title: p.state === "offer" ? "Close offer" : "Close position",
        rows: [
          ...(what === null ? [] : [{ label: "You get", value: what }]),
          { label: "Reserve", value: formatAda(p.reserveLovelace) },
          {
            label: "Rewards",
            value: formatAda(p.stake.withdrawableLovelace),
            ...(p.stake.withdrawableLovelace > 0n
              ? { tip: `${formatAda(share)} of it goes to the protocol.` }
              : {}),
          },
          {
            label: "Stake deposit",
            value: "2 ADA back",
            tip: "The lender token is burned.",
          },
        ],
        warning: late
          ? "More rewards may still land. Waiting may pay more."
          : null,
        warningTip: late
          ? "Rewards can still land for about two epochs after the ADA left."
          : null,
        walletHint:
          "Check your wallet: everything at the position comes to you.",
        doneText: "Closed. Everything is in your wallet.",
        lines: [],
      };
    }
    case "withdraw": {
      const p = action.position;
      const amount = p.stake.withdrawableLovelace;
      const share = treasuryShare(amount, config.settings.treasuryShareBps);
      const net = amount > share ? amount - share : 0n;
      const to = p.terms.rewardsTo;
      const small = amount < 10n * 1_000_000n;
      return {
        ...base,
        title: `Withdraw ${formatAda(amount)}`,
        rows: [
          { label: "Rewards", value: formatAda(amount) },
          {
            label: "Protocol share",
            value: formatAda(share),
            tip: "10% of each withdrawal, at least 1 ADA.",
          },
          { label: "You get", value: formatAda(net) },
          {
            label: "To",
            value: to === null ? "Your wallet" : shortAddress(to),
          },
        ],
        warning: small
          ? "Small withdrawal: at least 1 ADA goes to the protocol."
          : null,
        walletHint: `Check your wallet: ${formatAda(net)} coming in.`,
        doneText: "Rewards withdrawn.",
        doneRows: [{ label: "You got", value: formatAda(net) }],
        lines: [],
      };
    }
    case "transfer": {
      const p = action.position;
      const custom =
        action.side === "lender" &&
        (p.terms.rewardsTo !== null || p.terms.proceedsTo !== null);
      const sideWord = action.side === "lender" ? "Lender" : "Borrower";
      return {
        ...base,
        title: `Transfer the ${action.side} token`,
        rows: [
          {
            label: "You send",
            value: `${sideWord} token`,
            tip:
              action.side === "lender"
                ? "The new holder gets the lender side at once: the rewards, the repayment or the ADA, and every lender action."
                : "The new holder gets the borrower side at once: the right to repay and get the ADA back.",
          },
          { label: "To", value: shortAddress(action.to) },
          ...(custom
            ? [
                {
                  label: "Custom payouts",
                  value: "Keeps paying the old address",
                  tip: "Until the new holder changes the payouts.",
                },
              ]
            : []),
        ],
        warning: "Sending to a wrong address is permanent.",
        walletHint: "Check your wallet: one token leaving.",
        doneText: "Token sent.",
        doneRows: [{ label: "To", value: shortAddress(action.to) }],
        lines: [
          { label: "To", value: action.to },
          { label: "Token", value: shortAddress(action.unit) },
        ],
      };
    }
  }
}
