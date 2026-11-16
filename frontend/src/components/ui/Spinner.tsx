import type { CSSProperties } from 'react';
import { t } from '../../i18n';

/** Indeterminate spinner. Decorative unless `label` is given. */
export function Spinner({ size = 'md', label }: { size?: 'md' | 'lg'; label?: string }) {
  return (
    <span
      className={size === 'lg' ? 'spinner spinner-lg' : 'spinner'}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** Placeholder block while content loads. */
export function Skeleton({
  width = '100%',
  height = 14,
  style,
}: {
  width?: number | string;
  height?: number | string;
  style?: CSSProperties;
}) {
  return <span className="skeleton" aria-hidden="true" style={{ width, height, ...style }} />;
}

/** Full-area loading state with an accessible label. */
export function PageSpinner({ label = t('Loading…') }: { label?: string }) {
  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: 240, color: 'var(--brand)' }}>
      <Spinner size="lg" label={label} />
    </div>
  );
}
