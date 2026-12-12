import {
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

export interface SegmentOption<T> {
  value: T;
  label: ReactNode;
  /** a small count after the label ("Lending 3") */
  count?: number | undefined;
  /** an accessible name when the label is not plain text */
  ariaLabel?: string | undefined;
}

/**
 * A segmented control: radios on one track, with a porcelain thumb that slides to the choice
 * (spring, ~300ms; instant under reduced motion). One tab stop; arrow keys move and choose,
 * Home and End jump. `value: null` shows no thumb and leaves the first option focusable.
 */
export function SegmentedControl<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  size = "md",
  className = "",
}: {
  label: string;
  options: SegmentOption<T>[];
  value: T | null;
  onChange: (v: T) => void;
  disabled?: boolean;
  size?: "md" | "sm";
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = options.findIndex((o) => o.value === value);
  const focusable = at >= 0 ? at : 0;
  const pick = (i: number) => {
    const o = options[i];
    if (!o) return;
    onChange(o.value);
    refs.current[i]?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = options.length;
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (i + 1) % n
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (i - 1 + n) % n
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    pick(to);
  };
  const cls = ["segmented", size === "sm" && "segmented--sm", className]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cls}
      style={
        {
          "--n": options.length,
          "--i": Math.max(at, 0),
        } as CSSProperties
      }
    >
      {at >= 0 && <span className="segmented-thumb" aria-hidden="true" />}
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === at}
          aria-label={o.ariaLabel}
          tabIndex={i === focusable ? 0 : -1}
          disabled={disabled}
          onClick={() => {
            onChange(o.value);
          }}
          onKeyDown={(e) => {
            onKey(e, i);
          }}
        >
          {o.label}
          {o.count !== undefined && (
            <>
              {" "}
              <small className="num">{o.count}</small>
            </>
          )}
        </button>
      ))}
    </div>
  );
}
