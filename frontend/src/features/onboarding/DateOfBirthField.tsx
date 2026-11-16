import { useId } from 'react';
import { Icon } from '../../components/ui';
import { dateFormatter } from '../../lib/format';
import { t } from '../../i18n';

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

/** Month names in the language of the screen (the value of each option is the month number). */
const monthNames = () => {
  const f = dateFormatter({ month: 'long', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2000, i, 1))));
};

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
          aria-label={t('{label}, month', { label })}
          name={`${prefix}-month`}
          autoComplete="off"
          value={value.m}
          onChange={set('m')}
          aria-invalid={error ? true : undefined}
        >
          <option value="">{t('Month')}</option>
          {monthNames().map((n, i) => (
            <option key={n} value={String(i + 1)}>
              {n}
            </option>
          ))}
        </select>
        <select
          className="control"
          aria-label={t('{label}, day', { label })}
          name={`${prefix}-day`}
          autoComplete="off"
          value={value.d}
          onChange={set('d')}
          aria-invalid={error ? true : undefined}
        >
          <option value="">{t('Day')}</option>
          {Array.from({ length: 31 }, (_, i) => (
            <option key={i} value={String(i + 1)}>
              {i + 1}
            </option>
          ))}
        </select>
        <select
          className="control"
          aria-label={t('{label}, year', { label })}
          name={`${prefix}-year`}
          autoComplete="off"
          value={value.y}
          onChange={set('y')}
          aria-invalid={error ? true : undefined}
        >
          <option value="">{t('Year')}</option>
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
