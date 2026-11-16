import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';
import { tServer } from '../../i18n';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ label, hint, error, id, ...rest }, ref) {
  const auto = useId();
  const cid = id ?? auto;
  const describedby = [hint && `${cid}-hint`, error && `${cid}-err`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="check" style={{ cursor: 'default' }}>
      <input ref={ref} id={cid} type="checkbox" aria-describedby={describedby} aria-invalid={error ? true : undefined} {...rest} />
      <label htmlFor={cid} className="check-text" style={{ cursor: 'pointer' }}>
        {label}
      </label>
      {hint && (
        <div id={`${cid}-hint`} className="field-hint">
          {hint}
        </div>
      )}
      {error && (
        <div id={`${cid}-err`} role="alert" className="field-error">
          <Icon name="alert" />
          <span>{tServer(error)}</span>
        </div>
      )}
    </div>
  );
});

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  id?: string;
}

/** Toggle (role="switch"). Space/Enter toggles. */
export function Switch({ checked, onChange, label, disabled, id }: SwitchProps) {
  const auto = useId();
  const cid = id ?? auto;
  return (
    <div className="switch">
      <button
        id={cid}
        type="button"
        role="switch"
        aria-checked={checked}
        className="switch-track"
        disabled={disabled}
        onClick={() => onChange(!checked)}
        aria-labelledby={`${cid}-l`}
      />
      <label id={`${cid}-l`} htmlFor={cid}>
        {label}
      </label>
    </div>
  );
}
