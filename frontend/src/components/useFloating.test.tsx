import { act, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { placeTip } from "./InfoTooltip";
import { useFloating, type Viewport } from "./useFloating";

const place = vi.fn((a: DOMRect, _l: HTMLElement, view: Viewport) => ({
  left: a.left,
  top: view.height,
}));

function Probe({ open }: { open: boolean }) {
  const { anchor, layer, host, pos } = useFloating<
    HTMLButtonElement,
    HTMLDivElement,
    { left: number; top: number }
  >(open, place);
  return (
    <>
      <button ref={anchor} type="button">
        anchor
      </button>
      {open &&
        host !== null &&
        createPortal(
          <div
            ref={layer}
            data-testid="layer"
            data-pos={JSON.stringify(pos)}
          />,
          host,
        )}
    </>
  );
}

describe("useFloating: the layer escapes clipping and follows its anchor", () => {
  it("is portalled into the nearest sheet, not the page's <main> around it", () => {
    render(
      <main>
        <div role="dialog" aria-label="Sheet">
          <Probe open />
        </div>
      </main>,
    );
    expect(screen.getByTestId("layer").parentElement).toBe(
      screen.getByRole("dialog"),
    );
  });

  it("falls back to document.body outside any sheet or <main>", () => {
    render(<Probe open />);
    expect(screen.getByTestId("layer").parentElement).toBe(document.body);
  });

  it("renders nothing and listens to nothing while closed", () => {
    place.mockClear();
    render(<Probe open={false} />);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByTestId("layer")).toBeNull();
    expect(place).not.toHaveBeenCalled();
  });

  it("is placed on open, again on scroll and resize, and stops after closing", () => {
    place.mockClear();
    const { rerender } = render(<Probe open />);
    expect(place).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("layer").dataset.pos).toBe(
      JSON.stringify({ left: 0, top: window.innerHeight }),
    );
    act(() => {
      document.body.dispatchEvent(new Event("scroll")); // capture: any scroller counts
      window.dispatchEvent(new Event("resize"));
    });
    expect(place).toHaveBeenCalledTimes(3);
    rerender(<Probe open={false} />);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(place).toHaveBeenCalledTimes(3);
  });
});

describe("placeTip: the tip stays in the window (owner, 13 Dec: tips were cut off)", () => {
  const view = { width: 400, height: 800 };
  const tip = { width: 200, height: 60 };
  const at = (left: number, top: number) => ({
    left,
    right: left + 20,
    top,
    bottom: top + 20,
  });
  it("opens below, starting at the (i)", () => {
    expect(placeTip(at(100, 100), tip, view, "start")).toEqual({
      left: 90,
      top: 128,
    });
  });
  it('align="end" opens leftward, ending at the (i)', () => {
    expect(placeTip(at(300, 100), tip, view, "end").left).toBe(130);
  });
  it("flips above when there is no room below", () => {
    expect(placeTip(at(100, 750), tip, view, "start").top).toBe(682);
  });
  it("stays below when there is no room above either", () => {
    expect(
      placeTip(at(100, 30), tip, { width: 400, height: 100 }, "start").top,
    ).toBe(58);
  });
  it("is clamped inside both edges", () => {
    expect(placeTip(at(380, 100), tip, view, "start").left).toBe(192);
    expect(placeTip(at(0, 100), tip, view, "end").left).toBe(8);
  });
});
