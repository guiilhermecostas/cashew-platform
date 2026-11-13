import { useId } from 'react';
import { Icon } from '../../components/ui';

export interface DateParts {
  y: string;
  m: string;
  d: string;
}
export const EMPTY_DATE: DateParts = { y: '', m: '', d: '' };

/** "1990-04-07" → {y:'1990', m:'4', d:'7'}; anything else → empty parts. */
export function parseIsoDate(v: string | undefined): DateParts {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? '');
  return m ? { y: m[1]!, m: String(Number(m[2])), d: String(Number(m[3])) } : EMPTY_DATE;
}
/** Parts → "YYYY-MM-DD", or '' while any part is missing. Calendar validity (e.g. 31 Feb, 18+) is checked by birthDateSchema. */
export function toIsoDate({ y, m, d }: DateParts): string {
  return y && m && d ? `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` : '';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Date of birth as three selects: no typing formats, no locale ambiguity. Value lives in memory only. */
export function DateOfBirthField({
  label,
  value,
  onChange,
  error,
  prefix,
}: {
  label: string;
  value: DateParts;
  onChange: (v: DateParts) => void;
  error?: string | undefined;
  prefix: string;
}) {
  const id = useId();
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 103 }, (_, i) => String(thisYear - 18 - i));
  const set = (k: keyof DateParts) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const errId = error ? `${id}-err` : undefined;
  return (
    <fieldset className="dob" aria-describedby={errId}>
      <legend>{label}</legend>
      <div className="dob-row">
        <select
          className="control"
          aria-label={`${label}, month`}
          name={`${prefix}-month`}
          autoComplete="off"
          value={value.m}
          onChange={set('m')}
          aria-invalid={error ? true : undefined}
        >
          <option value="">Month</option>
          {MONTHS.map((n, i) => (
            <option key={n} value={String(i + 1)}>
              {n}
            </option>
          ))}
        </select>
        <select
          className="control"
          aria-label={`${label}, day`}
          name={`${prefix}-day`}
          autoComplete="off"
          value={value.d}
          onChange={set('d')}
          aria-invalid={error ? true : undefined}
        >
          <option value="">Day</option>
          {Array.from({ length: 31 }, (_, i) => (
            <option key={i} value={String(i + 1)}>
              {i + 1}
            </option>
          ))}
        </select>
        <select
          className="control"
          aria-label={`${label}, year`}
          name={`${prefix}-year`}
          autoComplete="off"
          value={value.y}
          onChange={set('y')}
          aria-invalid={error ? true : undefined}
        >
          <option value="">Year</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <div id={errId} role="alert" className="field-error">
          <Icon name="alert" />
          <span>{error}</span>
        </div>
      )}
    </fieldset>
  );
}
