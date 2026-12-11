import type { AppConfig, LoanStatus, LoanView } from "../lib/api/schemas";
import { formatAda, formatDate, formatToken } from "../lib/format";

export const STATUS_WORDS: Record<LoanStatus, string> = {
  active: "Open",
  "repay-window": "Repay now",
  claimable: "Not repaid",
  repaid: "Repaid",
  defaulted: "ADA claimed",
};

interface Props {
  caption: string;
  loans: LoanView[];
  side: "borrower" | "lender";
  config: AppConfig;
  onAction: (loan: LoanView) => void;
}

/** A borrower can repay in the window; a lender can claim once the loan is overdue. */
function actionFor(side: Props["side"], status: LoanStatus): string | null {
  if (side === "borrower" && status === "repay-window") return "Repay";
  if (side === "lender" && status === "claimable") return "Claim ADA";
  return null;
}

export function LoansTable({ caption, loans, side, config, onAction }: Props) {
  const tok = (n: bigint) =>
    formatToken(n, config.principal.decimals, config.principal.ticker);
  if (loans.length === 0) return <p className="muted">{caption}: none yet.</p>;
  return (
    <table>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{side === "borrower" ? "You got" : "You lent"}</th>
          <th scope="col">
            {side === "borrower" ? "You repay" : "You get back"}
          </th>
          <th scope="col">ADA locked</th>
          <th scope="col">
            {side === "borrower" ? "Repay from" : "Rewards so far"}
          </th>
          <th scope="col">Status</th>
          <th scope="col">
            <span className="sr-only">Action</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {loans.map((l) => {
          const action = actionFor(side, l.status);
          return (
            <tr key={l.name}>
              <td className="num">{tok(l.principalAmount)}</td>
              <td className="num">{tok(l.repayAmount)}</td>
              <td className="num">{formatAda(l.collateralLovelace, 0)}</td>
              <td className="num">
                {side === "borrower"
                  ? formatDate(l.repayFrom)
                  : formatAda(l.rewardsEarnedLovelace)}
              </td>
              <td>{STATUS_WORDS[l.status]}</td>
              <td>
                {action && (
                  <button
                    type="button"
                    onClick={() => {
                      onAction(l);
                    }}
                  >
                    {action}
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
