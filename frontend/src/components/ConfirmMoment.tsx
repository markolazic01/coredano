import type { ReactNode } from "react";
import { Ribbon } from "./Ribbon";

/** The confirm moment of a sheet (role="status"); reduced motion shows it all at once. */
export function ConfirmMoment({
  title,
  detail,
  children,
  testId,
}: {
  title: string;
  detail?: ReactNode;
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
