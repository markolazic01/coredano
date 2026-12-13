import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export const EDGE = 8;

export interface Viewport {
  width: number;
  height: number;
}

/** A layer portalled into the nearest sheet or <main> with fixed positioning, re-placed on scroll and resize. Keep `place` stable, or it re-subscribes every render. */
export function useFloating<A extends HTMLElement, L extends HTMLElement, P>(
  open: boolean,
  place: (anchor: DOMRect, layer: L, view: Viewport) => P,
): {
  anchor: RefObject<A | null>;
  layer: RefObject<L | null>;
  host: Element | null;
  pos: P | null;
} {
  const anchor = useRef<A>(null);
  const layer = useRef<L>(null);
  const [host, setHost] = useState<Element | null>(null);
  const [pos, setPos] = useState<P | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    setHost(anchor.current?.closest('[role="dialog"], main') ?? document.body);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || host === null) return;
    const update = () => {
      const a = anchor.current;
      const l = layer.current;
      if (!a || !l) return;
      setPos(
        place(a.getBoundingClientRect(), l, {
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      );
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, host, place]);
  return { anchor, layer, host, pos };
}
