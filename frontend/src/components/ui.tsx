import { useEffect, useState, type ReactNode } from "react";
import type { Loadable } from "../app/useApi";
import type { Notice } from "../lib/position";
import { ErrorMessage } from "./ErrorMessage";
import { InfoTooltip } from "./InfoTooltip";

/** Skeletons appear only after 150 ms, so fast loads never flash (UX_SPEC.md section 3). */
export function Skeleton({
  lines = 3,
  height = 20,
  label = "Loading",
}: {
  lines?: number;
  height?: number;
  label?: string;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setShown(true);
    }, 150);
    return () => {
      clearTimeout(t);
    };
  }, []);
  return (
    <div
      className="skeleton"
      role="status"
      aria-label={label}
      aria-busy="true"
      style={{ minHeight: lines * (height + 12) }}
    >
      {shown &&
        Array.from({ length: lines }, (_, i) => (
          <span key={i} className="skeleton-line" style={{ height }} />
        ))}
    </div>
  );
}

/** Renders `children(data)` once loaded; a skeleton while loading; the error with Retry otherwise. */
export function Load<T>({
  value,
  children,
  skeleton,
}: {
  value: Loadable<T>;
  children: (data: T) => ReactNode;
  skeleton?: ReactNode;
}) {
  switch (value.state) {
    case "loading":
      return skeleton ?? <Skeleton />;
    case "error":
      return <ErrorMessage error={value.error} retry={value.retry} />;
    case "ready":
      return children(value.data);
  }
}

export type PillTone = "ok" | "warn" | "danger" | "neutral" | "reward";

export function Pill({
  tone,
  children,
  title,
}: {
  tone: PillTone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`pill pill--${tone}`} title={title}>
      {children}
    </span>
  );
}

/** A labelled on/off switch (role="switch"). */
export function Switch({
  checked,
  onChange,
  children,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="switch"
      disabled={disabled}
      onClick={() => {
        onChange(!checked);
      }}
    >
      <span className="switch-track" aria-hidden="true">
        <span className="switch-knob" />
      </span>
      {children}
    </button>
  );
}

/** The kept seed (brand-mark.svg); the leaf sways on the Borrow page. */
export function Mark({
  size = 28,
  sway = false,
}: {
  size?: number;
  sway?: boolean;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M13 3.5H6.5a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3V11"
        fill="none"
        stroke="#0F5C4A"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="10" cy="14" r="3.8" fill="#0F5C4A" />
      <path
        d="M12.6 11.3L15.4 8.2"
        stroke="#0F5C4A"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        className={sway ? "sway" : undefined}
        d="M15.2 8.4C15.6 5.2 17.8 3.2 21.2 2.6C20.9 6 18.8 8.3 15.2 8.4Z"
        fill="#F2B33D"
        stroke="#17211C"
        strokeWidth=".6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The notices of spec 7 as pills; a live region, so a change is announced. */
export function Notices({ list }: { list: Notice[] }) {
  if (list.length === 0) return null;
  const tone: Record<Notice["kind"], PillTone> = {
    "window-open": "ok",
    "due-soon": "warn",
    repaid: "ok",
    reposted: "ok",
    defaulted: "danger",
    "still-waiting": "neutral",
    "notice-given": "warn",
  };
  return (
    <ul className="notices" aria-label="Notices">
      {list.map((n) => (
        <li key={n.kind}>
          <Pill tone={tone[n.kind]}>{n.text}</Pill>
        </li>
      ))}
    </ul>
  );
}

/** One fact: a 1-3 word label, a value with its unit, an optional explanation in a tip. */
export interface Fact {
  label: string;
  value: ReactNode;
  tip?: string | undefined;
  /** a test id on the row, for tests that must find it without matching copy */
  testId?: string | undefined;
}

/** Facts as label / value rows (owner decision, 12 Dec: a few rows, not sentences). */
export function Facts({
  rows,
  className = "",
  label,
}: {
  rows: Fact[];
  className?: string;
  label?: string;
}) {
  if (rows.length === 0) return null;
  return (
    <dl
      className={`rows${className ? ` ${className}` : ""}`}
      aria-label={label}
    >
      {rows.map((r) => (
        <div key={r.label} data-testid={r.testId}>
          <dt>
            {r.label}
            {r.tip && <InfoTooltip label={r.label}>{r.tip}</InfoTooltip>}
          </dt>
          <dd className="num">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One short warning line that protects money; the details in a tip. */
export function WarnLine({
  text,
  tip,
  tipLabel = "this warning",
}: {
  text: string;
  tip?: string | null | undefined;
  tipLabel?: string;
}) {
  return (
    <p className="well well--warn warn-line">
      <span>{text}</span>
      {tip && <InfoTooltip label={tipLabel}>{tip}</InfoTooltip>}
    </p>
  );
}
