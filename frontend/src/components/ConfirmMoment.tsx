import type { ReactNode } from "react";
import { Ribbon } from "./Ribbon";

/**
 * The confirm moment of a sheet once a transaction is confirmed: an ultramarine disc pops in,
 * its check draws, the ribbon draws behind it, and the title, detail and rows rise in turn.
 * Announced politely (role="status"). Reduced motion shows it all at once.
 */
export function ConfirmMoment({
  title,
  detail,
  children,
  testId,
}: {
  /** "Loan confirmed" */
  title: string;
  /** one short line: "On chain · block 3,912,408" */
  detail?: ReactNode;
  /** label / value rows of what happened, and the sheet's next actions */
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="yl-confirm" role="status" data-testid={testId}>
      <div className="yl-confirm-mark">
        <Ribbon height={150} className="yl-confirm-ribbon" />
        <div className="yl-ok">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <path d="M9 17.5l5.5 5.5L25 12" />
          </svg>
        </div>
      </div>
      <h3 className="yl-confirm-title yl-rise">{title}</h3>
      {detail && (
        <p className="muted yl-rise" style={{ animationDelay: "80ms" }}>
          {detail}
        </p>
      )}
      {children && (
        <div
          className="yl-confirm-body yl-rise"
          style={{ animationDelay: "140ms" }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
