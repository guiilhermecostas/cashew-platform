import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { niceMax, niceMaxInt, useWidth } from './util';
import './charts.css';

export interface BarDatum {
  /** Category label (axis + tooltip title). */
  label: string;
  value: number;
  /** Longer name for the tooltip title; defaults to `label`. */
  title?: string;
  /** Emphasised bar (e.g. the best day): drawn in the accent colour while the others stay neutral. */
  highlight?: boolean;
  /** Extra tooltip rows, e.g. [["Payments", "12"]]. */
  extra?: Array<[string, string]>;
}

export interface BarChartProps {
  data: BarDatum[];
  height?: number;
  /** Axis ticks and the main tooltip value. */
  formatY: (v: number) => string;
  /** Name of the measure in the tooltip ("Volume"). */
  valueLabel: string;
  /** Thickest bar in px (marks stay thin: the rest of the band is air). */
  maxBarWidth?: number;
  /** The values are counts: gridlines fall on whole numbers. */
  integer?: boolean;
  /** Colour of every bar when nothing is highlighted. */
  color?: string;
  /** Short description for screen readers. */
  ariaLabel: string;
}

const PAD = { l: 48, r: 8, t: 14, b: 22 };
const GAP = 2; // surface gap between neighbouring bars
const R = 4; // rounded data end

/** Rounded top corners (4px), square at the baseline: the bar grows from one baseline. */
export function barPath(x: number, y: number, w: number, base: number): string {
  const h = base - y;
  const r = Math.min(R, w / 2, h);
  if (h <= 0) return '';
  return `M${x} ${base}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${base}Z`;
}

/**
 * Responsive SVG column chart. One focusable chart: hover/touch a column, or use the arrow keys / Home / End, to read it in the
 * tooltip (Escape closes). Every value is also available in the table view the caller provides next to it.
 */
export function BarChart({
  data,
  height = 220,
  formatY,
  valueLabel,
  maxBarWidth = 24,
  integer,
  color = 'var(--s1)',
  ariaLabel,
}: BarChartProps) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const n = data.length;
  const w = Math.max(0, W - PAD.l - PAD.r);
  const ht = height - PAD.t - PAD.b;
  const peak = Math.max(...data.map((d) => d.value), 0) * 1.05;
  const max = integer ? niceMaxInt(peak) : niceMax(peak);
  const band = n ? w / n : 0;
  const bw = Math.max(1, Math.min(maxBarWidth, band - GAP));
  const Y = (v: number) => PAD.t + ht - (v / max) * ht;
  const anyHighlight = data.some((d) => d.highlight);
  const labelEvery = Math.max(1, Math.ceil(n / (W < 520 ? 5 : 10)));

  const move = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    setActive(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left - PAD.l) / (band || 1)))));
  };
  const onKey = (e: KeyboardEvent) => {
    const go = (i: number) => {
      e.preventDefault();
      setActive(Math.max(0, Math.min(n - 1, i)));
    };
    if (e.key === 'ArrowRight') go((active ?? -1) + 1);
    else if (e.key === 'ArrowLeft') go((active ?? n) - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(n - 1);
    else if (e.key === 'Escape') setActive(null);
  };

  const a = active !== null && data[active] ? active : null;
  const tipLeft = a === null ? 0 : Math.min(Math.max(PAD.l + band * a + band / 2, 80), Math.max(80, W - 80));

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
          onFocus={() => setActive((i) => i ?? 0)}
          onBlur={() => setActive(null)}
        >
          {[0, 1, 2, 3, 4].map((k) => {
            const v = (max / 4) * k;
            return (
              <g key={k}>
                <line className="gl" x1={PAD.l} x2={W - PAD.r} y1={Y(v)} y2={Y(v)} />
                <text x={PAD.l - 8} y={Y(v) + 4} textAnchor="end">
                  {formatY(v)}
                </text>
              </g>
            );
          })}
          {data.map((d, i) => {
            const cx = PAD.l + band * i + band / 2;
            const dim = anyHighlight && !d.highlight;
            return (
              <g key={i}>
                {i % labelEvery === 0 && (
                  <text x={cx} y={height - 6} textAnchor="middle">
                    {d.label}
                  </text>
                )}
                <path
                  className={`bar${a === i ? ' on' : ''}`}
                  d={barPath(cx - bw / 2, Y(d.value), bw, Y(0))}
                  style={{ fill: dim ? 'var(--s3)' : color }}
                  opacity={dim ? 0.55 : 1}
                />
              </g>
            );
          })}
          <rect
            x={PAD.l}
            y={0}
            width={w}
            height={height - PAD.b}
            fill="transparent"
            onPointerMove={move}
            onPointerDown={move}
            onPointerLeave={() => setActive(null)}
          />
        </svg>
      )}
      {a !== null && (
        <div className="chart-tip" style={{ left: tipLeft, top: Math.max(height >= 160 ? 84 : 4, Y(data[a]!.value) - 6) }} role="status">
          <div className="t">{data[a]!.title ?? data[a]!.label}</div>
          <div className="r">
            <span>
              <i style={{ background: data[a]!.highlight || !anyHighlight ? color : 'var(--s3)' }} />
              {valueLabel}
            </span>
            <b>{formatY(data[a]!.value)}</b>
          </div>
          {data[a]!.extra?.map(([k, v]) => (
            <div className="r" key={k}>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
