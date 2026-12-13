import type { ButtonHTMLAttributes, ReactNode } from "react";

/** Buttons by importance: one solid action per card (primary; ink for a final settle; quiet for the rest). */
export type Importance = "primary" | "ink" | "quiet";

export function Button({
  importance = "quiet",
  size = "md",
  wide = false,
  busy = false,
  busyLabel = "Waiting for wallet…",
  disabledReason,
  className = "",
  children,
  type = "button",
  disabled,
  onClick,
  ...rest
}: {
  importance?: Importance;
  size?: "md" | "sm";
  wide?: boolean;
  /** waiting on the wallet: disabled, the label says so */
  busy?: boolean;
  busyLabel?: string;
  /** Why the action can't run now: disables the button and replaces its label. */
  disabledReason?: string | null | undefined;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const blocked = Boolean(disabledReason);
  const cls = [
    "yl-btn",
    `yl-btn--${importance}`,
    size === "sm" && "yl-btn--sm",
    wide && "yl-btn--wide",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type={type}
      className={cls}
      disabled={disabled === true || busy || blocked}
      aria-busy={busy || undefined}
      {...rest}
      onClick={(e) => {
        // The second click of a double click is not a new decision: the button under the
        // pointer may have just replaced the one clicked (Borrow -> Stop waiting).
        if (e.detail > 1) return;
        onClick?.(e);
      }}
    >
      {busy ? busyLabel : blocked ? disabledReason : children}
    </button>
  );
}

export function CloseButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="yl-btn yl-btn--quiet yl-btn--sm yl-btn--icon"
      aria-label={label}
      onClick={onClick}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M3 3l10 10M13 3L3 13"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}
