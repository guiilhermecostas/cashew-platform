import {
  forwardRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Field } from './Field';
import { Icon } from './Icon';
import { t } from '../../i18n';

interface Fieldish {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  hideLabel?: boolean;
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement>, Fieldish {}

/** Text input with label, hint and error. Always pass a sensible `autoComplete` (username, email, given-name, tel, one-time-code…). */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, hideLabel, className, id, required, ...rest },
  ref,
) {
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel} id={id} required={required}>
      {(p) => <input ref={ref} className={`control${className ? ` ${className}` : ''}`} required={required} {...p} {...rest} />}
    </Field>
  );
});

export interface PasswordInputProps extends Omit<InputProps, 'type'> {
  /** 'current-password' for sign-in, 'new-password' for sign-up / reset / change. */
  autoComplete: 'current-password' | 'new-password';
}

/** Password input with a show/hide toggle (aria-pressed). Never logs or stores the value. */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  { label, hint, error, hideLabel, id, className, required, ...rest },
  ref,
) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel} id={id} required={required}>
      {(p) => (
        <div className="input-wrap">
          <input
            ref={ref}
            className={`control${className ? ` ${className}` : ''}`}
            type={shown ? 'text' : 'password'}
            required={required}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            {...p}
            {...rest}
          />
          <span className="input-adorn">
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              onClick={() => setShown((s) => !s)}
              aria-pressed={shown}
              aria-label={shown ? t('Hide password') : t('Show password')}
            >
              <Icon name={shown ? 'eye-off' : 'eye'} />
            </button>
          </span>
        </div>
      )}
    </Field>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, Fieldish {}
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, hint, error, hideLabel, className, id, required, ...rest },
  ref,
) {
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel} id={id} required={required}>
      {(p) => <textarea ref={ref} className={`control${className ? ` ${className}` : ''}`} required={required} {...p} {...rest} />}
    </Field>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement>, Fieldish {
  /** Convenience: renders <option>s. Or pass <option> children. */
  options?: Array<{ value: string; label: string; disabled?: boolean }>;
  placeholder?: string;
}
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, hideLabel, className, id, required, options, placeholder, children, ...rest },
  ref,
) {
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel} id={id} required={required}>
      {(p) => (
        <select ref={ref} className={`control${className ? ` ${className}` : ''}`} required={required} {...p} {...rest}>
          {placeholder && <option value="">{placeholder}</option>}
          {options?.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
          {children}
        </select>
      )}
    </Field>
  );
});
