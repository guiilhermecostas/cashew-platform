export interface SparklineProps {
  values: Array<number | null>;
  width?: number;
  height?: number;
  color?: string;
  /** Accessible summary, e.g. "Volume trend, last 7 days". Omit to hide from assistive tech. */
  ariaLabel?: string;
  /** Stretch to the container width (the viewBox still uses `width`/`height`); the stroke keeps its thickness. */
  fluid?: boolean;
}

/** Tiny trend line (null values leave gaps). Renders "—" when there are fewer than 2 points. */
export function Sparkline({ values, width = 110, height = 28, color = 'var(--line-main)', ariaLabel, fluid }: SparklineProps) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return <span className="muted">—</span>;
  const lo = Math.min(...nums),
    hi = Math.max(...nums),
    rng = hi - lo || 1,
    step = width / (values.length - 1);
  let d = '',
    pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${(i * step).toFixed(1)} ${(height - 3 - ((v - lo) / rng) * (height - 6)).toFixed(1)} `;
    pen = true;
  });
  return (
    <svg
      className={fluid ? 'spark spark-fluid' : 'spark'}
      viewBox={`0 0 ${width} ${height}`}
      width={fluid ? '100%' : width}
      height={height}
      preserveAspectRatio={fluid ? 'none' : undefined}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
    >
      <path
        d={d}
        fill="none"
        style={{ stroke: color }}
        strokeWidth={1.8}
        vectorEffect={fluid ? 'non-scaling-stroke' : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
