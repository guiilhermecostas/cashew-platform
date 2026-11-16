import { useId, type ReactNode } from 'react';
import { Icon } from './Icon';
import { tServer } from '../../i18n';

export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
}

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  /** Error message; also sets aria-invalid on the control and is announced politely. */
  error?: string | undefined;
  required?: boolean;
  /** Visually hide the label (still read by screen readers). */
  hideLabel?: boolean;
  id?: string;
  className?: string;
  /** Render prop receiving the ids/aria props to spread on your control. */
  children: (p: FieldControlProps) => ReactNode;
}

/** Label + control + hint + error with correct aria wiring. All form components are built on it. */
export function Field({ label, hint, error, required, hideLabel, id, className, children }: FieldProps) {
  const auto = useId();
  const cid = id ?? auto;
  const hintId = hint ? `${cid}-hint` : undefined;
  const errId = error ? `${cid}-err` : undefined;
  const describedby = [hintId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field${className ? ` ${className}` : ''}`}>
      <label htmlFor={cid} className={hideLabel ? 'sr-only' : 'field-label'}>
        {label}
      </label>
      {children({
        id: cid,
        ...(describedby ? { 'aria-describedby': describedby } : {}),
        ...(error ? { 'aria-invalid': true as const } : {}),
        ...(required ? { 'aria-required': true as const } : {}),
      })}
      {hint && (
        <div id={hintId} className="field-hint">
          {hint}
        </div>
      )}
      {error && (
        <div id={errId} role="alert" className="field-error">
          <Icon name="alert" />
          <span>{tServer(error)}</span>
        </div>
      )}
    </div>
  );
}
