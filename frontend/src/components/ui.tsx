import type { ReactNode } from "react";
import type { Loadable } from "../app/useApi";
import type { AppConfig, PricedConfig } from "../lib/api/schemas";
import { LOAN_SIZES } from "../lib/loan";
import { ErrorMessage } from "./ErrorMessage";

/** Renders `ready(data)` once loaded; a quiet line while loading; the error otherwise. */
export function Load<T>({
  value,
  children,
}: {
  value: Loadable<T>;
  children: (data: T) => ReactNode;
}) {
  switch (value.state) {
    case "loading":
      return <p className="muted">Loading…</p>;
    case "error":
      return <ErrorMessage error={value.error} />;
    case "ready":
      return children(value.data);
  }
}

export function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="card surface">
      <div className="label">{label}</div>
      <div className="big">{value}</div>
    </div>
  );
}

export function LoanSizePicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (pct: number) => void;
}) {
  return (
    <fieldset>
      <legend>Loan size</legend>
      <div className="segmented">
        {LOAN_SIZES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={value === s}
            onClick={() => {
              onChange(s);
            }}
          >
            {s}%
          </button>
        ))}
      </div>
      <p className="label">of your ADA's value</p>
    </fieldset>
  );
}

export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="rows">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Renders `children` only once the backend knows an ADA price. */
export function WithPrice({
  config,
  children,
}: {
  config: AppConfig;
  children: (config: PricedConfig) => ReactNode;
}) {
  const { adaUsd } = config;
  if (adaUsd === null) {
    return (
      <p className="muted" role="status">
        The ADA price is not available yet. Try again in a minute.
      </p>
    );
  }
  return children({ ...config, adaUsd });
}
