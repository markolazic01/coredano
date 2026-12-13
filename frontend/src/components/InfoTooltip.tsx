import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { EDGE, useFloating, type Viewport } from "./useFloating";

interface Pos {
  left: number;
  top: number;
}

/** Where the tip goes: below the (i), flipped above if it would leave the window, and
 * clamped sideways so it never runs off either edge (owner, 13 Dec: tips were cut off). */
export function placeTip(
  anchor: { left: number; right: number; top: number; bottom: number },
  tip: { width: number; height: number },
  view: Viewport,
  align: "start" | "end",
): Pos {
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
  // The open tip is mounted in the nearest sheet or <main> (useFloating), not deep in a card.
  const place = useCallback(
    (a: DOMRect, t: HTMLSpanElement, view: Viewport) =>
      placeTip(
        a,
        { width: t.offsetWidth, height: t.offsetHeight },
        view,
        align,
      ),
    [align],
  );
  const {
    anchor: btn,
    layer: pop,
    host,
    pos,
  } = useFloating<HTMLButtonElement, HTMLSpanElement, Pos>(open, place);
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
  }, [open, btn]);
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
