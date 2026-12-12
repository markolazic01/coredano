import { sparkPath } from "../lib/adaHistory";

/**
 * A word-sized trend line (dataviz skill: one series, no axes, no legend): 1.5px in the chart
 * hue. Decorative: the control it sits in carries the numbers in its accessible name.
 */
export function Sparkline({
  closes,
  width = 72,
  height = 24,
}: {
  closes: number[];
  width?: number;
  height?: number;
}) {
  const d = sparkPath(closes, width, height);
  return (
    <svg
      className="yl-spark"
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      aria-hidden="true"
      focusable="false"
    >
      {d && <path d={d} />}
    </svg>
  );
}
