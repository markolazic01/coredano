import type { ReactNode } from "react";
import { InfoTooltip } from "./InfoTooltip";

/**
 * One label / value row: a 1-3 word label that never wraps ("Max borrow"), an optional (i),
 * and the value right-aligned in tabular figures. Rows sit in a <dl> (`LabelValues`).
 */
export function LabelValue({
  label,
  value,
  tip,
  testId,
  tone,
}: {
  label: string;
  value: ReactNode;
  tip?: string | undefined;
  testId?: string | undefined;
  /** "accent" for a reward figure; "err" for a value that is the problem */
  tone?: "accent" | "err" | undefined;
}) {
  return (
    <div className="yl-kv" data-testid={testId}>
      <dt>
        {label}
        {tip && <InfoTooltip label={label}>{tip}</InfoTooltip>}
      </dt>
      <dd className={`num${tone ? ` yl-kv--${tone}` : ""}`}>{value}</dd>
    </div>
  );
}

export interface LabelValueRow {
  label: string;
  value: ReactNode;
  tip?: string | undefined;
  testId?: string | undefined;
  tone?: "accent" | "err" | undefined;
}

/** About five label / value rows: the facts of a card, hairlines between them. */
export function LabelValues({
  rows,
  label,
  closed = false,
  className = "",
}: {
  rows: LabelValueRow[];
  /** an accessible name for the list, when the card has none */
  label?: string;
  /** a hairline under the last row too */
  closed?: boolean;
  className?: string;
}) {
  if (rows.length === 0) return null;
  const cls = ["yl-kvs", closed && "yl-kvs--closed", className]
    .filter(Boolean)
    .join(" ");
  return (
    <dl className={cls} aria-label={label}>
      {rows.map((r) => (
        <LabelValue key={r.label} {...r} />
      ))}
    </dl>
  );
}
