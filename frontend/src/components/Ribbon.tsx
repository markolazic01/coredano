import type { CSSProperties } from "react";
import { RIBBON_PATHS, RIBBON_VIEWBOX } from "./ribbonPaths";

/**
 * The nine-strand ribbon. It draws in once (900ms, strands 40ms apart). `flow` adds the one
 * slow light loop, and only where rewards accrue (an active lender position): the ribbon is a
 * variable reward flow, never a price chart or a forecast. Decorative (aria-hidden); with
 * reduced motion it is drawn at once and the loop is off.
 */
export function Ribbon({
  width = "100%",
  height = 136,
  strokeWidth = 1.6,
  flow = false,
  className = "",
}: {
  width?: number | string;
  height?: number | string;
  strokeWidth?: number;
  flow?: boolean;
  className?: string;
}) {
  const strands = (cls: string) => (
    <g className={cls}>
      {RIBBON_PATHS.map((d, i) => (
        <path
          key={d}
          d={d}
          pathLength={260}
          strokeWidth={strokeWidth}
          style={{ "--i": i } as CSSProperties}
        />
      ))}
    </g>
  );
  return (
    <svg
      className={`yl-ribbon${flow ? " yl-ribbon--flow" : ""}${className ? ` ${className}` : ""}`}
      viewBox={RIBBON_VIEWBOX}
      preserveAspectRatio="none"
      style={{ width, height }}
      aria-hidden="true"
      focusable="false"
      data-testid="ribbon"
    >
      {strands("yl-ribbon-base")}
      {flow && strands("yl-ribbon-flow")}
    </svg>
  );
}
