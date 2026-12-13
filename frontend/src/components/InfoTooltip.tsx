import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const EDGE = 8; // keep the tip this far inside the window

/** Where the tip goes: below the (i), flipped above if it would leave the window, and
 * clamped sideways so it never runs off either edge (owner, 13 Dec: tips were cut off). */
export function placeTip(
  anchor: { left: number; right: number; top: number; bottom: number },
  tip: { width: number; height: number },
  view: { width: number; height: number },
  align: "start" | "end",
): { left: number; top: number } {
  const wanted =
    align === "end" ? anchor.right + 10 - tip.width : anchor.left - 10;
  const left = Math.max(EDGE, Math.min(wanted, view.width - tip.width - EDGE));
  const below = anchor.bottom + 8;
  const top =
    below + tip.height > view.height - EDGE &&
    anchor.top - 8 - tip.height >= EDGE
      ? anchor.top - 8 - tip.height
      : below;
  return { left, top };
}

/**
 * An (i) button with a short explanation (owner decision, 12 Dec: explanations go in a tooltip,
 * never in inline paragraphs). The text is the button's accessible description, so a screen
 * reader hears it on focus; it shows on hover, focus or tap, and Escape or leaving hides it.
 * The tip is rendered on document.body with fixed positioning (placeTip), so no card or
 * sheet that clips its overflow can cut it off; `align="end"` prefers opening leftward.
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
  const pop = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // The open tip is mounted in the nearest sheet or <main>, not deep in a card: fixed
  // positioning escapes the card's clipping, and the tip stays inside a page landmark.
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    setHost(btn.current?.closest('[role="dialog"], main') ?? document.body);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || host === null) return;
    const place = () => {
      const b = btn.current;
      const t = pop.current;
      if (!b || !t) return;
      setPos(
        placeTip(
          b.getBoundingClientRect(),
          { width: t.offsetWidth, height: t.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight },
          align,
        ),
      );
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, align, host]);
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
      className="tip"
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
      {/* The description always lives in place (screen readers hear it on focus); the
          visible tip exists only while open, so nothing sits outside the page's landmarks. */}
      <span id={id} className="sr-only">
        {children}
      </span>
      {open &&
        host !== null &&
        createPortal(
          <span
            ref={pop}
            role="tooltip"
            className="tip-pop"
            style={
              pos === null
                ? { left: 0, top: 0, visibility: "hidden" }
                : { left: pos.left, top: pos.top }
            }
          >
            {children}
          </span>,
          host,
        )}
    </span>
  );
}
