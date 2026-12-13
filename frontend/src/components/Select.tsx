import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** a short second line under the label */
  hint?: string;
}

const EDGE = 8;

/** Where the list goes: under the trigger and as wide, flipped above when there is no room. */
export function placeList(
  anchor: { left: number; top: number; bottom: number; width: number },
  listHeight: number,
  view: { width: number; height: number },
): { left: number; top: number; width: number } {
  const width = Math.min(anchor.width, view.width - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(anchor.left, view.width - width - EDGE));
  const below = anchor.bottom + 6;
  const above = anchor.top - 6 - listHeight;
  const top =
    below + listHeight > view.height - EDGE && above >= EDGE ? above : below;
  return { left, top, width };
}

/**
 * The app's dropdown (owner, 13 Dec: the native select looked broken). A button with
 * role="combobox" that opens a listbox: arrows, Home/End, Enter/Space, Escape and typing a
 * letter all work; a click outside closes it. The list is mounted in the nearest sheet or
 * <main> with fixed positioning, so a card that clips its overflow can't cut it off.
 */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  id,
  size = "md",
  className,
}: {
  /** the accessible name (and the visible label, unless the caller renders one with htmlFor=id) */
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (v: T) => void;
  id?: string;
  /** md: a form field; sm: a compact pill (sort controls) */
  size?: "md" | "sm";
  className?: string;
}) {
  const auto = useId();
  const btnId = id ?? `${auto}-btn`;
  const listId = `${auto}-list`;
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [host, setHost] = useState<Element | null>(null);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const selected = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const current = options[selected];

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  }, []);
  const openAt = (i: number) => {
    setActive(i);
    setOpen(true);
  };
  const pick = (i: number) => {
    const o = options[i];
    if (o !== undefined && o.value !== value) onChange(o.value);
    close(true);
  };

  useLayoutEffect(() => {
    if (!open) return;
    setHost(btn.current?.closest('[role="dialog"], main') ?? document.body);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || host === null) return;
    const place = () => {
      const b = btn.current;
      const l = list.current;
      if (!b || !l) return;
      setPos(
        placeList(b.getBoundingClientRect(), l.offsetHeight, {
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      );
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, host]);
  // A press outside the trigger and the list closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || list.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, close]);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    const move = (i: number) => {
      e.preventDefault();
      if (open) setActive(i);
      else openAt(i);
    };
    switch (e.key) {
      case "ArrowDown":
        move(open ? Math.min(active + 1, last) : selected);
        return;
      case "ArrowUp":
        move(open ? Math.max(active - 1, 0) : selected);
        return;
      case "Home":
        move(0);
        return;
      case "End":
        move(last);
        return;
      case "Enter":
      case " ":
        e.preventDefault();
        if (open) pick(active);
        else openAt(selected);
        return;
      case "Escape":
        if (!open) return;
        // Only the list closes: the sheet around it keeps its own Escape.
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        close(true);
        return;
      case "Tab":
        if (open) close(false);
        return;
      default:
        if (e.key.length === 1 && /\S/.test(e.key)) {
          const from = open ? active : selected;
          const k = e.key.toLowerCase();
          for (let n = 1; n <= options.length; n++) {
            const i = (from + n) % options.length;
            if (options[i]?.label.toLowerCase().startsWith(k)) {
              move(i);
              return;
            }
          }
        }
    }
  };

  return (
    <>
      <button
        ref={btn}
        id={btnId}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${String(active)}` : undefined}
        className={`yl-dd yl-dd--${size}${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
        onClick={() => {
          if (open) close(false);
          else openAt(selected);
        }}
        onKeyDown={onKey}
      >
        <span className="yl-dd-value">{current?.label}</span>
        <svg
          className="yl-dd-chev"
          viewBox="0 0 16 16"
          width="16"
          height="16"
          aria-hidden="true"
        >
          <path
            d="M4 6l4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open &&
        host !== null &&
        createPortal(
          <ul
            ref={list}
            id={listId}
            role="listbox"
            aria-label={label}
            className="yl-dd-list"
            style={
              pos === null
                ? { left: 0, top: 0, visibility: "hidden" }
                : { left: pos.left, top: pos.top, minWidth: pos.width }
            }
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={`${listId}-${String(i)}`}
                role="option"
                aria-selected={i === selected}
                className={`yl-dd-opt${i === active ? " is-active" : ""}`}
                onMouseEnter={() => {
                  setActive(i);
                }}
                onMouseDown={(e) => {
                  // Keep focus on the trigger.
                  e.preventDefault();
                }}
                onClick={() => {
                  pick(i);
                }}
                // Focus stays on the trigger (aria-activedescendant); this covers a screen
                // reader's virtual cursor activating an option directly.
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    pick(i);
                  }
                }}
              >
                <span className="yl-dd-opt-text">
                  <span>{o.label}</span>
                  {o.hint !== undefined && (
                    <span className="yl-dd-hint">{o.hint}</span>
                  )}
                </span>
                {i === selected && (
                  <svg
                    viewBox="0 0 16 16"
                    width="16"
                    height="16"
                    aria-hidden="true"
                  >
                    <path
                      d="M3.5 8.5l3 3 6-7"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </li>
            ))}
          </ul>,
          host,
        )}
    </>
  );
}
