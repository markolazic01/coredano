import { linearScale, niceCeil } from "../../lib/chart";

export interface Bar {
  label: string;
  value: number;
  highlight?: boolean;
}

interface Props {
  bars: Bar[];
  ariaLabel: string;
  format: (v: number) => string;
  height?: number;
}

const W = 480;
const PAD = { top: 24, bottom: 28, left: 8, right: 8 };

/** Vertical bars, one series, value labels on top. A hidden table carries the numbers. */
export function BarChart({ bars, ariaLabel, format, height = 200 }: Props) {
  const max = niceCeil(Math.max(0, ...bars.map((b) => b.value)));
  const y = linearScale([0, max], [height - PAD.bottom, PAD.top]);
  const slot = (W - PAD.left - PAD.right) / Math.max(1, bars.length);
  const barW = Math.min(56, slot * 0.6);
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${String(W)} ${String(height)}`}
        role="img"
        aria-label={ariaLabel}
      >
        <line
          x1={PAD.left}
          x2={W - PAD.right}
          y1={y(0)}
          y2={y(0)}
          stroke="var(--border)"
        />
        {bars.map((b, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const top = y(b.value);
          return (
            <g key={b.label}>
              <title>{`${b.label}: ${format(b.value)}`}</title>
              <rect
                x={cx - barW / 2}
                y={top}
                width={barW}
                height={Math.max(0, y(0) - top)}
                rx={4}
                fill={b.highlight ? "var(--accent)" : "#64748b"}
              />
              <text x={cx} y={top - 6} textAnchor="middle" className="num">
                {format(b.value)}
              </text>
              <text x={cx} y={height - 8} textAnchor="middle">
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {bars.map((b) => (
            <tr key={b.label}>
              <th scope="row">{b.label}</th>
              <td>{format(b.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
