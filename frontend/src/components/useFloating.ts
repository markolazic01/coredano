import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** keep a floating layer this far inside the window */
export const EDGE = 8;

export interface Viewport {
  width: number;
  height: number;
}

/**
 * A layer that floats next to an anchor (InfoTooltip's tip, Select's list). While `open`, it
 * finds a host, the nearest sheet or <main> (document.body otherwise): the layer is portalled
 * there with fixed positioning, so it escapes a card's clipping and stays inside a page
 * landmark. `place` turns the anchor's rect, the layer's node and the window into a position;
 * it runs on open and again on every scroll (capture: any scroller) and resize. Keep `place`
 * stable (module function or useCallback), or it re-subscribes every render.
 * Returns the refs to attach to the anchor and the layer, the host (null until known) and
 * the position (null until first placed).
 */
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
