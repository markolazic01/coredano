import { describe, expect, it } from "vitest";
import { extent, linePath, linearScale, niceCeil } from "./chart";

describe("chart helpers", () => {
  it("maps a domain onto a range, inverted for SVG y", () => {
    const y = linearScale([0, 10], [100, 0]);
    expect(y(0)).toBe(100);
    expect(y(5)).toBe(50);
    expect(linearScale([3, 3], [0, 10])(3)).toBe(5);
  });

  it("rounds an axis maximum up to a nice number", () => {
    expect(niceCeil(7.3)).toBe(10);
    expect(niceCeil(0.62)).toBe(1);
    expect(niceCeil(230)).toBe(250);
    expect(niceCeil(1.5)).toBe(2);
    expect(niceCeil(0)).toBe(1);
  });

  it("finds the extent, with a default for no data", () => {
    expect(extent([3, 1, 2])).toEqual([1, 3]);
    expect(extent([])).toEqual([0, 1]);
  });

  it("draws a path", () => {
    expect(
      linePath([
        { x: 0, y: 1 },
        { x: 2, y: 3 },
      ]),
    ).toBe("M0.0,1.0L2.0,3.0");
  });
});
