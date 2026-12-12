import { RIBBON_PATHS, RIBBON_VIEWBOX } from "./ribbonPaths";
import {
  LOGO_NAME,
  LOGO_RIBBON,
  LOGO_RIBBON_WIDTH,
  LOGO_VIEWBOX,
} from "./logoPaths";

/**
 * The YieldLoan wordmark from brand/yieldloan.svg at its own proportions (about 155 x 27 in
 * the nav). No shadow, outline or gradient. Decorative here: the link around it is named.
 */
export function Logo({ height = 27 }: { height?: number }) {
  return (
    <svg
      className="yl-logo"
      viewBox={LOGO_VIEWBOX}
      height={height}
      width={Math.round((height * 1145) / 200)}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={LOGO_RIBBON}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={LOGO_RIBBON_WIDTH}
      />
      <path d={LOGO_NAME} fill="var(--ink)" />
    </svg>
  );
}

/** The ribbon alone: compact branding (the phone header). */
export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      className="yl-logo-mark"
      viewBox={RIBBON_VIEWBOX}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {RIBBON_PATHS.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={9}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
