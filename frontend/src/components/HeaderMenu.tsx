import { useEffect, useRef, useState } from "react";
import { useTheme } from "../lib/theme";

/**
 * The header's quiet "more" menu: How it works and the theme (owner, 13 Dec: a lighter header;
 * the theme no longer needs a wallet on phones).
 */
export function HeaderMenu({ onHelp }: { onHelp: () => void }) {
  const [open, setOpen] = useState(false);
  const [theme, toggle] = useTheme();
  const root = useRef<HTMLDivElement>(null);
  const dark = theme === "dark";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <div className="header-menu" ref={root}>
      <button
        type="button"
        className="icon-btn header-more"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <div className="header-menu-pop" role="menu" aria-label="More">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onHelp();
            }}
          >
            How it works
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dark}
            onClick={toggle}
          >
            Dark mode
            <span
              className={`header-switch${dark ? " is-on" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      )}
    </div>
  );
}
