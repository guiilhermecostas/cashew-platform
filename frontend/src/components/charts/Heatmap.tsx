import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useWidth } from './util';
import './charts.css';
import { t } from '../../i18n';

export interface HeatmapProps {
  /** rows x cols of non-negative numbers (e.g. 7 weekdays x 24 hours). */
  values: number[][];
  rowLabels: string[];
  /** One label per column; only some are drawn when space is tight. */
  colLabels: string[];
  /** Tooltip text for a cell: [title, value]. */
  describe: (row: number, col: number, value: number) => [string, string];
  /** Name of the measure in the tooltip ("Approved payments"). */
  valueLabel: string;
  ariaLabel: string;
  cellHeight?: number;
}

/** Steps of the single-hue ramp: share of the accent mixed into the surface (step 0 = empty cell). */
export const HEAT_STEPS = [0, 18, 36, 58, 80, 100] as const;
/** 0 for an empty cell, otherwise 1..5 by share of the maximum. */
export const heatStep = (v: number, max: number): number => (v <= 0 || max <= 0 ? 0 : Math.max(1, Math.min(5, Math.ceil((v / max) * 5))));
export const heatColor = (step: number): string =>
  step === 0 ? 'var(--surface-2)' : `color-mix(in srgb, var(--brand) ${HEAT_STEPS[step]}%, var(--surface))`;

const LABEL_W = 34;
const TOP = 16;
const GAP = 2;

/**
 * Sequential single-hue heatmap. Cells are marks, not controls: the whole grid is ONE tab stop; arrow keys move the highlighted
 * cell and the tooltip follows (Escape closes). The caller renders the same numbers as a table for screen readers.
 */
export function Heatmap({ values, rowLabels, colLabels, describe, valueLabel, ariaLabel, cellHeight = 20 }: HeatmapProps) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [cell, setCell] = useState<[number, number] | null>(null);
  const rows = values.length;
  const cols = values[0]?.length ?? 0;
  const max = Math.max(...values.flat(), 0);
  const cw = cols ? Math.max(4, (W - LABEL_W) / cols) : 0;
  const height = TOP + rows * cellHeight;
  const every = cw < 18 ? 3 : 1;

  const move = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const c = Math.floor((e.clientX - r.left - LABEL_W) / cw);
    const rr = Math.floor((e.clientY - r.top - TOP) / cellHeight);
    setCell(c >= 0 && c < cols && rr >= 0 && rr < rows ? [rr, c] : null);
  };
  const onKey = (e: KeyboardEvent) => {
    const [r0, c0] = cell ?? [0, -1];
    const to = (r: number, c: number) => {
      e.preventDefault();
      setCell([Math.max(0, Math.min(rows - 1, r)), Math.max(0, Math.min(cols - 1, c))]);
    };
    if (e.key === 'ArrowRight') to(r0, c0 + 1);
    else if (e.key === 'ArrowLeft') to(r0, c0 - 1);
    else if (e.key === 'ArrowDown') to(r0 + 1, c0);
    else if (e.key === 'ArrowUp') to(r0 - 1, c0);
    else if (e.key === 'Home') to(r0, 0);
    else if (e.key === 'End') to(r0, cols - 1);
    else if (e.key === 'Escape') setCell(null);
  };

  const tip = cell ? describe(cell[0], cell[1], values[cell[0]]![cell[1]]!) : null;
  return (
    <div className="chart heat" ref={ref} style={{ height }}>
      {W > 0 && rows > 0 && (
        <svg
          width={W}
          height={height}
          viewBox={`0 0 ${W} ${height}`}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          onKeyDown={onKey}
          onFocus={() => setCell((c) => c ?? [0, 0])}
          onBlur={() => setCell(null)}
        >
          {colLabels.map((l, c) =>
            c % every === 0 ? (
              <text key={c} x={LABEL_W + c * cw + cw / 2} y={10} textAnchor="middle">
                {l}
              </text>
            ) : null,
          )}
          {values.map((row, r) => (
            <g key={r}>
              <text x={LABEL_W - 8} y={TOP + r * cellHeight + cellHeight / 2 + 4} textAnchor="end">
                {rowLabels[r]}
              </text>
              {row.map((v, c) => (
                <rect
                  key={c}
                  className={`cell${cell && cell[0] === r && cell[1] === c ? ' on' : ''}`}
                  x={LABEL_W + c * cw + GAP / 2}
                  y={TOP + r * cellHeight + GAP / 2}
                  width={Math.max(1, cw - GAP)}
                  height={cellHeight - GAP}
                  rx={3}
                  style={{ fill: heatColor(heatStep(v, max)) }}
                />
              ))}
            </g>
          ))}
          <rect
            x={LABEL_W}
            y={TOP}
            width={W - LABEL_W}
            height={rows * cellHeight}
            fill="transparent"
            onPointerMove={move}
            onPointerDown={move}
            onPointerLeave={() => setCell(null)}
          />
        </svg>
      )}
      {cell && tip && (
        <div
          className="chart-tip"
          style={{
            left: Math.min(Math.max(LABEL_W + cell[1] * cw + cw / 2, 80), Math.max(80, W - 80)),
            top: TOP + cell[0] * cellHeight - 2,
          }}
          role="status"
        >
          <div className="t">{tip[0]}</div>
          <div className="r">
            <span>{valueLabel}</span>
            <b>{tip[1]}</b>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Fewer … More" scale for the ramp (the colour-to-value key; the table carries the exact numbers). */
export function HeatLegend({ lo = t('Fewer'), hi = t('More') }: { lo?: string; hi?: string }) {
  return (
    <div className="heat-legend" aria-hidden="true">
      <span>{lo}</span>
      {HEAT_STEPS.map((_, s) => (
        <i key={s} style={{ background: heatColor(s) }} />
      ))}
      <span>{hi}</span>
    </div>
  );
}
