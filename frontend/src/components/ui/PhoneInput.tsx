import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  caretAfterDigits,
  defaultPhoneCountry,
  detectInternational,
  exampleNational,
  formatNational,
  phoneCountries,
  splitE164,
  toE164,
  type CountryCode,
} from '../../lib/phone';
import { CountrySelect } from './CountrySelect';
import { Field } from './Field';
import { t } from '../../i18n';

export interface PhoneInputProps {
  label: ReactNode;
  /** E.164 value ("+14155550134"), or "" when empty. Partial input is emitted too, so the caller can validate it. */
  value: string;
  onChange: (e164: string) => void;
  error?: string | undefined;
  hint?: ReactNode;
  required?: boolean;
  name?: string;
  id?: string;
  disabled?: boolean;
  defaultCountry?: CountryCode;
}

const MAX_DIGITS = 15; // E.164 upper bound

/**
 * Country picker + national number field. The number is formatted the way people write it in the chosen country
 * (as-you-type), pasting "+49 30 123456" switches the country automatically, and the value handed to the form is
 * always E.164 so the server validates exactly what the user sees.
 */
export function PhoneInput({ label, value, onChange, error, hint, required, name, id, disabled, defaultCountry }: PhoneInputProps) {
  const countries = useMemo(phoneCountries, []);
  const initial = useMemo(() => splitE164(value) ?? { country: defaultCountry ?? defaultPhoneCountry(), digits: '' }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [country, setCountry] = useState<CountryCode>(initial.country);
  const [digits, setDigits] = useState(initial.digits);
  /** While the user is still typing a "+" calling code that is not recognised yet, show their raw text. */
  const [pending, setPending] = useState<string | null>(null);
  const emitted = useRef(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  // Follow external changes (e.g. the form was reset after saving).
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    const s = splitE164(value);
    if (s) {
      setCountry(s.country);
      setDigits(s.digits);
    } else if (!value) setDigits('');
    setPending(null);
  }, [value]);

  const display = pending ?? formatNational(country, digits);
  useLayoutEffect(() => {
    if (caret.current !== null && inputRef.current && document.activeElement === inputRef.current)
      inputRef.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const emit = (c: CountryCode, d: string) => {
    const v = toE164(c, d);
    emitted.current = v;
    onChange(v);
  };

  const handleInput = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw.trimStart().startsWith('+')) {
      const intl = detectInternational(raw);
      if (!intl) {
        setPending(raw.replace(/[^\d+\s()-]/g, '').slice(0, 24)); // still typing the calling code
        return;
      }
      setPending(null);
      setCountry(intl.country);
      setDigits(intl.digits.slice(0, MAX_DIGITS));
      emit(intl.country, intl.digits.slice(0, MAX_DIGITS));
      return;
    }
    setPending(null);
    let next = raw.replace(/\D/g, '');
    let before = raw.slice(0, e.target.selectionStart ?? raw.length).replace(/\D/g, '').length;
    // Deleting a separator such as ")" or "-" should delete the digit in front of it instead of being re-added.
    if (next === digits && raw.length < display.length && before > 0) {
      next = digits.slice(0, before - 1) + digits.slice(before);
      before -= 1;
    }
    next = next.slice(0, MAX_DIGITS);
    setDigits(next);
    caret.current = caretAfterDigits(formatNational(country, next), before);
    emit(country, next);
  };

  const handleCountry = (next: CountryCode) => {
    setCountry(next);
    setPending(null);
    emit(next, digits);
    inputRef.current?.focus();
  };

  const example = exampleNational(country);
  return (
    <Field
      label={label}
      hint={hint ?? (example ? t('Example: {example}', { example }) : undefined)}
      error={error}
      required={required}
      id={id}
    >
      {(p) => (
        <div className="phone-field">
          <CountrySelect
            options={countries}
            value={country}
            onChange={(c) => handleCountry(c as CountryCode)}
            label={t('Phone country')}
            disabled={!!disabled}
          />
          <input
            ref={inputRef}
            className="control"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            spellCheck={false}
            name={name}
            required={required}
            disabled={disabled}
            placeholder={example}
            value={display}
            onChange={handleInput}
            {...p}
          />
        </div>
      )}
    </Field>
  );
}
