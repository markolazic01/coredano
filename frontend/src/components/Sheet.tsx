import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseButton } from "./Button";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** "drawer": right side (bottom under 640 px); "dialog": centred */
  variant?: "drawer" | "dialog";
  /** "wide" (680 px) for a chart, e.g. the ADA price history */
  size?: "md" | "wide";
  /** one short line under the title ("Binance daily close, ADA/USDT") */
  subtitle?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, summary, [tabindex]:not([tabindex="-1"])';

/**
 * A porcelain sheet over a scrim: it slides in from the right (from the bottom on a phone),
 * the same edge every time. Labelled, traps focus, Esc closes, and focus returns to what
 * opened it (UX_SPEC.md section 10).
 */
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
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !ref.current) return;
      const items = Array.from(
        ref.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    const node = ref.current;
    node?.addEventListener("keydown", onKey);
    return () => {
      node?.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  // Portalled to <body>: a transformed ancestor (the page slide) would otherwise trap the
  // fixed layer inside the page box, so the scrim covered only part of the window.
  return createPortal(
    <div className={`sheet-layer sheet-layer--${variant}`}>
      <div
        className="scrim"
        aria-hidden="true"
        onClick={() => {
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
