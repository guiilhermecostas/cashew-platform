import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { niceMax, niceMaxInt, seriesColor, useWidth } from './util';

export interface LineSeries {
  name: string;
  /** `null` leaves a gap (no data for that point). */
  values: Array<number | null>;
  /** CSS colour; defaults to the theme's categorical palette. */
  color?: string;
  /** Comparison series (e.g. previous period): dashed, no dot, drawn lighter. */
  dashed?: boolean;
  /** Fill under the line. */
  area?: boolean;
}

export interface LineChartProps {
  /** One entry per data point (timestamps or indexes). Every series needs the same length. */
  x: number[];
  series: LineSeries[];
  height?: number;
  formatY: (v: number) => string;
  formatX: (x: number) => string;
  /** Tooltip title; defaults to formatX. */
  formatTitle?: (x: number) => string;
  /** Fixed top of the value axis (e.g. 100 for percentages); defaults to a "nice" maximum of the data. */
  yMax?: number;
  /** The values are counts: gridlines fall on whole numbers. */
  integer?: boolean;
  /** Short description for screen readers, e.g. "Gross volume, last 30 days". */
  ariaLabel: string;
  /**
   * Quiet, minimal look: no value axis (the tooltip carries the numbers), a single baseline, only the first/last/middle date,
   * a thin accent line over a very soft fill and a dotted grey comparison line.
   */
  minimal?: boolean;
  /** Full-precision value shown in the tooltip; defaults to `formatY` (which is often compact, e.g. "$1.5K"). */
  formatValue?: (v: number) => string;
}

const PAD = { l: 48, r: 8, t: 8, b: 22 };
const PAD_MIN = { l: 4, r: 4, t: 12, b: 24 };

/** Responsive SVG line/area chart with a hover/touch/keyboard crosshair tooltip. Colours come from CSS variables. */
export function LineChart({
  x,
  series,
  height = 260,
  formatY,
  formatX,
  formatTitle,
  yMax,
  integer,
  ariaLabel,
  minimal = false,
  formatValue,
}: LineChartProps) {
  const PAD_ = minimal ? PAD_MIN : PAD;
  const [ref, W] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const n = x.length;
  const w = Math.max(0, W - PAD_.l - PAD_.r),
    ht = height - PAD_.t - PAD_.b;
  const peak = Math.max(...series.flatMap((s) => s.values.filter((v): v is number => v !== null)), 0) * 1.05;
  const max = yMax ?? (integer ? niceMaxInt(peak) : niceMax(peak));
  const X = (i: number) => PAD_.l + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const Y = (v: number) => PAD_.t + ht - (v / max) * ht;
  const solid = series.filter((s) => !s.dashed);

  const move = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const px = e.clientX - r.left;
    setActive(Math.max(0, Math.min(n - 1, Math.round(((px - PAD_.l) / (w || 1)) * (n - 1)))));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActive((a) => Math.min(n - 1, (a ?? -1) + 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive((a) => Math.max(0, (a ?? n) - 1));
    } else if (e.key === 'Escape') setActive(null);
  };

  const ticks = Math.min(n, minimal ? (W < 520 ? 2 : 3) : W < 520 ? 4 : 7);
  const tip = active !== null && n > 0 ? { i: active, left: Math.min(Math.max(X(active), 80), Math.max(80, W - 80)) } : null;

  return (
    <div className="chart" ref={ref} style={{ height }}>
      {W > 0 && n > 0 && (
        <svg
          width={W}
          height={height}
          viewBox={`0 0 ${W} ${height}`}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          {(minimal ? [0] : [0, 1, 2, 3, 4]).map((k) => {
            const v = (max / 4) * k,
              y = Y(v);
            return (
              <g key={k}>
                <line className="gl" x1={PAD_.l} x2={W - PAD_.r} y1={y} y2={y} />
                {!minimal && (
                  <text x={PAD_.l - 8} y={y + 4} textAnchor="end">
                    {formatY(v)}
                  </text>
                )}
              </g>
            );
          })}
          {Array.from({ length: ticks }, (_, k) => {
            const i = Math.round((k / (ticks - 1 || 1)) * (n - 1));
            return (
              <text key={k} x={X(i)} y={height - 6} textAnchor={k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle'}>
                {formatX(x[i]!)}
              </text>
            );
          })}
          {series.map((s, si) => {
            const color = s.color ?? seriesColor(si);
            let pen = false;
            const d = s.values
              .map((v, i) => {
                if (v === null) {
                  pen = false;
                  return '';
                }
                const seg = `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`;
                pen = true;
                return seg;
              })
              .filter(Boolean)
              .join(' ');
            const gaps = s.values.some((v) => v === null);
            const id = `${gid}-${si}`;
            return (
              <g key={s.name}>
                {s.area && !gaps && (
                  <>
                    <defs>
                      <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" style={{ stopColor: color, stopOpacity: minimal ? 0.14 : 0.22 }} />
                        <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
                      </linearGradient>
                    </defs>
                    <path d={`${d} L${X(n - 1).toFixed(1)} ${Y(0)} L${X(0).toFixed(1)} ${Y(0)} Z`} fill={`url(#${id})`} />
                  </>
                )}
                <path
                  className={minimal && s.dashed ? 'ln ln-ref' : 'ln'}
                  d={d}
                  style={minimal && s.dashed ? undefined : { stroke: color, opacity: s.dashed ? 0.75 : 1 }}
                  strokeDasharray={s.dashed && !minimal ? '5 5' : undefined}
                />
              </g>
            );
          })}
          {tip && (
            <g>
              <line className="cross" x1={X(tip.i)} x2={X(tip.i)} y1={PAD_.t} y2={PAD_.t + ht} />
              {solid.map((s) =>
                s.values[tip.i] === null ? null : (
                  <circle
                    key={s.name}
                    cx={X(tip.i)}
                    cy={Y(s.values[tip.i] ?? 0)}
                    r={4.5}
                    style={{ fill: s.color ?? seriesColor(series.indexOf(s)), stroke: 'var(--surface)' }}
                    strokeWidth={2}
                  />
                ),
              )}
            </g>
          )}
          <rect
            x={PAD_.l}
            y={PAD_.t}
            width={w}
            height={ht}
            fill="transparent"
            onPointerMove={move}
            onPointerDown={move}
            onPointerLeave={() => setActive(null)}
          />
        </svg>
      )}
      {tip && (
        <div className="chart-tip" style={{ left: tip.left, top: PAD_.t + 4 + ht * 0.35 }} role="status">
          <div className="t">{(formatTitle ?? formatX)(x[tip.i]!)}</div>
          {series.map((s, si) => (
            <div className="r" key={s.name}>
              <span>
                {s.dashed ? <i className="ref" /> : <i style={{ background: s.color ?? seriesColor(si) }} />}
                {s.name}
              </span>
              <b>{s.values[tip.i] == null ? '—' : (formatValue ?? formatY)(s.values[tip.i]!)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Legend for LineChart series (dashed series get a dashed swatch). */
export function ChartLegend({ series }: { series: Array<Pick<LineSeries, 'name' | 'color' | 'dashed'>> }) {
  return (
    <div className="legend">
      {series.map((s, i) => (
        <span key={s.name}>
          <i className={s.dashed ? 'dash' : undefined} style={s.dashed ? undefined : { background: s.color ?? seriesColor(i) }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}
