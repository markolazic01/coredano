import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  changeText,
  chartGeometry,
  formatDay,
  formatUsd,
  nearestIndex,
  RANGES,
  sample,
  sliceRange,
  type AdaHistory,
  type Range,
} from "../lib/adaHistory";
import { Dot } from "./Chip";
import { SegmentedControl } from "./SegmentedControl";

// The SVG box: a 560 x 244 plot from y=8, price labels to its right, dates under it.
const VW = 616;
const VH = 280;
const PLOT = { width: 560, height: 244, top: 8 };

/**
 * The ADA price history (dataviz skill): one series, a 2px line over a 10% wash, hairline grid,
 * one price axis. Ranges 30D / 90D / 1Y / All above it. The crosshair snaps to the nearest
 * close on hover; the chart is a slider for the keyboard (arrows a day, Page keys a week,
 * Home / End), so every value is reachable without a pointer, and a sampled table is there
 * for screen readers. The latest close is marked with the vermilion index dot.
 */
export function PriceChart({
  history,
  initialRange = "1Y",
  note,
}: {
  history: AdaHistory;
  initialRange?: Range["id"];
  /** a short line under the chart, e.g. "Preprod uses a fixed $0.45 oracle price" */
  note?: ReactNode;
}) {
  const [rangeId, setRangeId] = useState<Range["id"]>(initialRange);
  const [hover, setHover] = useState<number | null>(null);
  const range = RANGES.find((r) => r.id === rangeId) ?? RANGES[2];
  const days = range?.days ?? 365;
  const pts = useMemo(
    () => sliceRange(history.points, days),
    [history.points, days],
  );
  const g = useMemo(
    () => chartGeometry(pts, PLOT, rangeId === "All" ? "year" : "short"),
    [pts, rangeId],
  );
  const last = pts[pts.length - 1];
  const first = pts[0];
  if (!last || !first) return null;
  const hp = hover === null ? null : (pts[hover] ?? null);
  const shown = hp ?? last;
  const at = hover ?? pts.length - 1;
  const clamp = (i: number) => Math.max(0, Math.min(pts.length - 1, i));

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -7,
      PageUp: 7,
    };
    if (e.key === "Escape") {
      if (hover !== null) e.stopPropagation(); // the first Escape only clears the readout
      setHover(null);
      return;
    }
    const by = step[e.key];
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? pts.length - 1
          : by !== undefined
            ? clamp(at + by)
            : null;
    if (to === null) return;
    e.preventDefault();
    setHover(to);
  };

  const rangeName = range?.name ?? "";
  const valueText = `${formatUsd(shown[1])} on ${formatDay(shown[0], "long")}`;
  const tipLeft = hp
    ? `${Math.min(88, Math.max(8, (g.x(hp[0]) / VW) * 100)).toFixed(1)}%`
    : "0";

  return (
    <div className="yl-pricechart">
      <div className="yl-pricechart-head">
        <div>
          <p className="yl-fig yl-fig--sm">{formatUsd(shown[1])}</p>
          <p className="muted num yl-pricechart-sub">
            {formatDay(shown[0], "long")} · {changeText(pts)} over {rangeName}
          </p>
        </div>
        <SegmentedControl
          label="Range"
          size="sm"
          options={RANGES.map((r) => ({ value: r.id, label: r.id }))}
          value={rangeId}
          onChange={(id) => {
            setRangeId(id);
            setHover(null);
          }}
        />
      </div>
      <div
        className="yl-chart"
        role="slider"
        tabIndex={0}
        aria-label={`ADA price, ${rangeId}: from ${formatUsd(first[1])} to ${formatUsd(last[1])}. Arrow keys read each close.`}
        aria-valuemin={0}
        aria-valuemax={pts.length - 1}
        aria-valuenow={at}
        aria-valuetext={valueText}
        onKeyDown={onKey}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          if (b.width === 0) return;
          const x = ((e.clientX - b.left) / b.width) * VW;
          const day = first[0] + (x / PLOT.width) * (last[0] - first[0]);
          setHover(clamp(nearestIndex(pts, day)));
        }}
        onPointerLeave={() => {
          setHover(null);
        }}
        onBlur={() => {
          setHover(null);
        }}
      >
        <svg
          viewBox={`0 0 ${String(VW)} ${String(VH)}`}
          aria-hidden="true"
          focusable="false"
        >
          {g.grid.map((l) => (
            <g key={l.label}>
              <line
                className="gl"
                x1={0}
                x2={PLOT.width}
                y1={l.y.toFixed(1)}
                y2={l.y.toFixed(1)}
              />
              <text className="ax" x={568} y={(l.y + 4).toFixed(1)}>
                {l.label}
              </text>
            </g>
          ))}
          {g.ticks.map((t) => (
            <text
              key={`${t.label}-${t.anchor}`}
              className="ax"
              x={t.x.toFixed(1)}
              y={276}
              textAnchor={t.anchor}
            >
              {t.label}
            </text>
          ))}
          <path className="ar" d={g.area} />
          <path key={rangeId} className="ln" d={g.line} pathLength={1} />
          <circle
            className="now"
            cx={g.x(last[0]).toFixed(1)}
            cy={g.y(last[1]).toFixed(1)}
            r={5}
          />
          {hp && (
            <>
              <line
                className="xh"
                x1={g.x(hp[0]).toFixed(1)}
                x2={g.x(hp[0]).toFixed(1)}
                y1={PLOT.top}
                y2={PLOT.top + PLOT.height}
              />
              <circle
                className="pt"
                cx={g.x(hp[0]).toFixed(1)}
                cy={g.y(hp[1]).toFixed(1)}
                r={5}
              />
            </>
          )}
        </svg>
        {hp && (
          <div className="yl-ctip" style={{ left: tipLeft }} aria-hidden="true">
            <b>{formatUsd(hp[1])}</b>
            {formatDay(hp[0], "long")}
          </div>
        )}
      </div>
      <div className="yl-pricechart-foot muted">
        <span className="yl-pricechart-latest">
          <Dot />
          <span className="num">
            Latest close {formatUsd(last[1])} · {formatDay(last[0], "long")}
          </span>
        </span>
        <span>{history.source}</span>
        {note && <span>{note}</span>}
      </div>
      <table className="sr-only">
        <caption>ADA daily close, {rangeName}, sampled</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Close</th>
          </tr>
        </thead>
        <tbody>
          {sample(pts, 12).map((p) => (
            <tr key={p[0]}>
              <td>{formatDay(p[0], "long")}</td>
              <td>{formatUsd(p[1])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
