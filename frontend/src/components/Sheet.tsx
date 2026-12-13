import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseButton } from "./Button";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** "drawer": right side (bottom under 640 px); "dialog": centred */
  variant?: "drawer" | "dialog";
  size?: "md" | "wide";
  subtitle?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, summary, [tabindex]:not([tabindex="-1"])';

/** A sheet over a scrim: labelled, traps focus, Esc closes, focus returns to the opener. */
export function Sheet({
  title,
  onClose,
  children,
  variant = "drawer",
  size = "md",
  subtitle,
}: Props) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const opener = document.activeElement;
    const sheet = ref.current;
    const layer = sheet?.parentElement;
    ref.current?.focus();
    // The page behind is inert while the sheet is open: no focus, typing or clicks reach it,
    // even when focus falls to <body> because the focused button inside went away.
    const made = Array.from(document.body.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== layer && !el.hasAttribute("inert"),
    );
    for (const el of made) el.setAttribute("inert", "");
    const topmost = () => {
      const layers = document.querySelectorAll(".sheet-layer");
      return layers[layers.length - 1] === layer;
    };
    // On the document, not the sheet: keys still work when focus is lost to <body>.
    const onKey = (e: KeyboardEvent) => {
      if (!sheet || !topmost()) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const inside = sheet.contains(document.activeElement);
      if (!inside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      for (const el of made) el.removeAttribute("inert");
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  // Portalled to <body>: a transformed ancestor would otherwise trap the fixed layer.
  return createPortal(
    <div className={`sheet-layer sheet-layer--${variant}`}>
      <div
        className="scrim"
        aria-hidden="true"
        onClick={(e) => {
          // The sheet can shrink under a double click (signing starts): its second click is no
          // decision to close.
          if (e.detail > 1) return;
          close.current();
        }}
      />
      <div
        ref={ref}
        className={`sheet sheet--${variant}${size === "wide" ? " sheet--wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
      >
        <div className="sheet-head">
          <div>
            <h2 id={id} className="display">
              {title}
            </h2>
            {subtitle && <p className="sheet-sub">{subtitle}</p>}
          </div>
          <CloseButton
            label={`Close ${title}`}
            onClick={() => {
              close.current();
            }}
          />
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
