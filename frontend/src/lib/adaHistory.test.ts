import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADA_SOURCE,
  changeText,
  chartGeometry,
  downsample,
  formatDay,
  formatUsd,
  loadAdaHistory,
  nearestIndex,
  parseAdaHistory,
  RANGES,
  sample,
  sliceRange,
  sparkPath,
  type DayClose,
} from "./adaHistory";

const RAW = resolve(process.cwd(), "../docs/v1/backtest/ada_daily.json");
const ASSET = resolve(process.cwd(), "public/data/ada-daily.json");

describe("the shipped ADA history asset", () => {
  const raw = JSON.parse(readFileSync(RAW, "utf8")) as [number, number][];
  const expected = { source: ADA_SOURCE, points: downsample(raw) };
  if (process.env.WRITE_ADA_ASSET === "1")
    writeFileSync(ASSET, `${JSON.stringify(expected)}\n`);
  const asset = parseAdaHistory(JSON.parse(readFileSync(ASSET, "utf8")));

  it("is the downsampled back-test data (regenerate: WRITE_ADA_ASSET=1)", () => {
    expect(asset).toEqual(expected);
  });

  it("keeps every day of the last year and the first and last close", () => {
    const last = raw[raw.length - 1];
    const first = raw[0];
    if (!last || !first) throw new Error("no data");
    expect(asset.points.at(-1)?.[0]).toBe(last[0]);
    expect(asset.points[0]?.[0]).toBe(first[0]);
    expect(sliceRange(asset.points, 365)).toHaveLength(365);
    expect(asset.points.length).toBeLessThan(raw.length / 2);
  });

  it("the latest close is 12 Dec 2026", () => {
    const last = asset.points.at(-1);
    expect(last && formatDay(last[0], "long")).toBe("12 Dec 2026");
  });
});

describe("parseAdaHistory", () => {
  it("accepts increasing days with positive closes", () => {
    const h = parseAdaHistory({
      source: "s",
      points: [
        [1, 0.5],
        [2, 0.6],
      ],
    });
    expect(h.points).toHaveLength(2);
  });
  it("rejects days out of order", () => {
    expect(() =>
      parseAdaHistory({
        source: "s",
        points: [
          [2, 0.5],
          [1, 0.6],
        ],
      }),
    ).toThrow(/increase/);
  });
  it("rejects a wrong shape or a non-positive close", () => {
    expect(() => parseAdaHistory({ points: [[1, 0.5]] })).toThrow();
    expect(() =>
      parseAdaHistory({
        source: "s",
        points: [
          [1, 0],
          [2, 1],
        ],
      }),
    ).toThrow();
  });
});

describe("downsample", () => {
  const raw: [number, number][] = Array.from({ length: 30 }, (_, i) => [
    100 + i,
    1 + i / 1000 + 0.000049,
  ]);
  it("keeps the daily tail, every step-th day before it, and the first day", () => {
    const out = downsample(raw, 5, 7);
    const days = out.map((p) => p[0]);
    expect(days).toEqual([100, 101, 108, 115, 122, 125, 126, 127, 128, 129]);
  });
  it("rounds closes to 4 decimals", () => {
    expect(downsample(raw, 5, 7)[0]?.[1]).toBe(1);
  });
  it("is empty for no data", () => {
    expect(downsample([])).toEqual([]);
  });
});

const pts: DayClose[] = [
  [10, 1],
  [11, 2],
  [12, 1.5],
  [13, 3],
];

describe("ranges and readouts", () => {
  it("the four ranges are 30D, 90D, 1Y and All", () => {
    expect(RANGES.map((r) => r.id)).toEqual(["30D", "90D", "1Y", "All"]);
  });
  it("sliceRange counts back from the latest close", () => {
    expect(sliceRange(pts, 2).map((p) => p[0])).toEqual([12, 13]);
    expect(sliceRange(pts, Number.POSITIVE_INFINITY)).toHaveLength(4);
    expect(sliceRange([], 30)).toEqual([]);
  });
  it("changeText signs the change from first to last", () => {
    expect(changeText(pts)).toBe("+200.0%");
    expect(
      changeText([
        [1, 2],
        [2, 1],
      ]),
    ).toBe("−50.0%");
    expect(changeText([])).toBe("");
  });
  it("formatUsd shows 4 decimals under $10, 2 above", () => {
    expect(formatUsd(0.45)).toBe("$0.4500");
    expect(formatUsd(12.345)).toBe("$12.35");
  });
  it("formatDay has long, short and year styles", () => {
    expect(formatDay(20799, "short")).toBe("12 Dec");
    expect(formatDay(20799, "year")).toBe("2026");
  });
  it("nearestIndex snaps to the closest day", () => {
    expect(nearestIndex(pts, 11.4)).toBe(1);
    expect(nearestIndex(pts, 99)).toBe(3);
  });
  it("sample keeps first and last and at most n points", () => {
    expect(sample(pts, 2)).toEqual([pts[0], pts[3]]);
    expect(sample(pts, 10)).toBe(pts);
  });
});

describe("chartGeometry", () => {
  const g = chartGeometry(pts, { width: 100, height: 50, top: 0 });
  it("spans the width from the first to the last day", () => {
    expect(g.x(10)).toBe(0);
    expect(g.x(13)).toBe(100);
    expect(g.line.startsWith("M0.0 ")).toBe(true);
  });
  it("puts higher closes higher, inside a padded scale", () => {
    expect(g.y(3)).toBeLessThan(g.y(1));
    expect(g.y(3)).toBeGreaterThan(0);
    expect(g.y(1)).toBeLessThan(50);
  });
  it("closes the area at the baseline and gives 4 gridlines and 4 ticks", () => {
    expect(g.area.endsWith("L100 50L0 50Z")).toBe(true);
    expect(g.grid).toHaveLength(4);
    expect(g.ticks.map((t) => t.anchor)).toEqual([
      "start",
      "middle",
      "middle",
      "end",
    ]);
  });
  it("is empty for no data and draws flat data without dividing by zero", () => {
    expect(chartGeometry([], { width: 1, height: 1, top: 0 }).line).toBe("");
    const flat = chartGeometry(
      [
        [1, 1],
        [2, 1],
      ],
      { width: 10, height: 10, top: 0 },
    );
    expect(flat.line).not.toContain("NaN");
  });
});

describe("sparkPath", () => {
  it("fits the closes inside the box", () => {
    const d = sparkPath([1, 2, 3], 72, 24);
    expect(d).toBe("M1.0 22.0L36.0 12.0L71.0 2.0");
  });
  it("draws flat data mid-height and needs two points", () => {
    expect(sparkPath([2, 2], 10, 10)).toBe("M1.0 5.0L9.0 5.0");
    expect(sparkPath([1], 10, 10)).toBe("");
  });
});

describe("loadAdaHistory", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("fetches the asset under the base path", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            source: "s",
            points: [
              [1, 1],
              [2, 2],
            ],
          }),
        ),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const h = await loadAdaHistory("/app/");
    expect(h.points).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledWith("/app/data/ada-daily.json");
  });
  it("fails on an HTTP error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("", { status: 404 }))),
    );
    await expect(loadAdaHistory("/")).rejects.toThrow(/404/);
  });
});
