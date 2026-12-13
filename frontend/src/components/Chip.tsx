import type { ReactNode } from "react";

/** A small vermilion index dot: a moment that needs you. Decorative; the words say it too. */
export function Dot() {
  return <span className="yl-dot" aria-hidden="true" />;
}

/** A status chip: always a word and a mark, never colour alone. */
export type ChipTone = "active" | "repay" | "claim" | "offer" | "ended";

export function StatusChip({
  tone,
  children,
}: {
  tone: ChipTone;
  children: ReactNode;
}) {
  return <span className={`yl-chip yl-chip--${tone}`}>{children}</span>;
}

export function FilterChip({
  pressed,
  onClick,
  count,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  count?: number | undefined;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="yl-fchip"
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
      {count !== undefined && (
        <>
          {" "}
          <small className="num">{count}</small>
        </>
      )}
    </button>
  );
}
