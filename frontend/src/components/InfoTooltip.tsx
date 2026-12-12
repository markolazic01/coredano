import { useEffect, useId, useRef, useState } from "react";

/**
 * An (i) button with a short explanation (owner decision, 12 Dec: explanations go in a tooltip,
 * never in inline paragraphs). The text is the button's accessible description, so a screen
 * reader hears it on focus; it shows on hover, focus or tap, and Escape or leaving hides it.
 * It opens below the (i), so a tip on a sheet's first row is never cut off; `align="end"`
 * opens it leftward for an (i) at the end of a line.
 */
export function InfoTooltip({
  label,
  children,
  align = "start",
}: {
  /** what it explains: the button is named "About {label}" */
  label: string;
  children: string;
  align?: "start" | "end";
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  // Escape closes only the tip. A native listener on the button runs before the sheet's own
  // (components/Sheet.tsx listens on its node, which React's synthetic events reach too late).
  useEffect(() => {
    const b = btn.current;
    if (!open || !b) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    b.addEventListener("keydown", onKey);
    return () => {
      b.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <span
      className={`tip${align === "end" ? " tip--end" : ""}`}
      onMouseEnter={() => {
        setOpen(true);
      }}
      onMouseLeave={() => {
        setOpen(false);
      }}
    >
      <button
        ref={btn}
        type="button"
        className="tip-btn"
        aria-label={`About ${label}`}
        aria-describedby={id}
        onFocus={() => {
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
        onClick={() => {
          // Open, not toggle: a mouse click follows hover and focus, which already opened it.
          setOpen(true);
        }}
      >
        <span aria-hidden="true">i</span>
      </button>
      <span id={id} role="tooltip" className="tip-pop" hidden={!open}>
        {children}
      </span>
    </span>
  );
}
