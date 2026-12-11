import { extent, linePath, linearScale, niceCeil } from "../../lib/chart";
import { formatDate } from "../../lib/format";

export interface Point {
  t: number;
  v: number;
}

interface Props {
  points: Point[];
  ariaLabel: string;
  format: (v: number) => string;
  /** a horizontal reference line, e.g. the at-risk price */
  marker?: { value: number; label: string };
  height?: number;
}

const W = 560;
const PAD = { top: 16, bottom: 24, left: 44, right: 12 };

/** One series over time, 2px line, optional dashed marker. A hidden table summarises it. */
export function LineChart({
  points,
  ariaLabel,
  format,
  marker,
  height = 220,
}: Props) {
  const [t0, t1] = extent(points.map((p) => p.t));
  const top = niceCeil(Math.max(marker?.value ?? 0, ...points.map((p) => p.v)));
  const x = linearScale([t0, t1], [PAD.left, W - PAD.right]);
  const y = linearScale([0, top], [height - PAD.bottom, PAD.top]);
  const last = points.at(-1);
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${String(W)} ${String(height)}`}
        role="img"
        aria-label={ariaLabel}
      >
        {[0, top / 2, top].map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--border)"
            />
            <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
              {format(v)}
            </text>
          </g>
        ))}
        <path
          d={linePath(points.map((p) => ({ x: x(p.t), y: y(p.v) })))}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2}
        />
        {marker && (
          <g>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(marker.value)}
              y2={y(marker.value)}
              stroke="var(--orange)"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
            <text
              x={W - PAD.right}
              y={y(marker.value) - 6}
              textAnchor="end"
              className="risk-label"
            >
              {marker.label}
            </text>
          </g>
        )}
        {last && (
          <circle cx={x(last.t)} cy={y(last.v)} r={4} fill="var(--accent)">
            <title>{`${formatDate(last.t)}: ${format(last.v)}`}</title>
          </circle>
        )}
        {points.length > 0 && (
          <>
            <text x={PAD.left} y={height - 6}>
              {formatDate(t0)}
            </text>
            <text x={W - PAD.right} y={height - 6} textAnchor="end">
              {formatDate(t1)}
            </text>
          </>
        )}
      </svg>
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {points.length > 0 && (
            <>
              <tr>
                <th scope="row">Lowest</th>
                <td>{format(Math.min(...points.map((p) => p.v)))}</td>
              </tr>
              <tr>
                <th scope="row">Highest</th>
                <td>{format(Math.max(...points.map((p) => p.v)))}</td>
              </tr>
            </>
          )}
          {last && (
            <tr>
              <th scope="row">Latest</th>
              <td>{format(last.v)}</td>
            </tr>
          )}
          {marker && (
            <tr>
              <th scope="row">{marker.label}</th>
              <td>{format(marker.value)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </figure>
  );
}
