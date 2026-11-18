import { useEffect, useState } from 'react';
import { COUNTRIES, KYC_STATUSES, type Audience, type KycStatus } from '@cashew/shared';
import { Checkbox, Input, Textarea } from '../../components/ui';
import { t, tc, tn } from '../../i18n';

/** What the picker edits: plain strings, turned into an `Audience` only when valid (the server validates again, strictly). */
export interface AudienceForm {
  specific: boolean;
  kyc: KycStatus[];
  countries: string;
  accounts: string;
}
export const EMPTY_AUDIENCE: AudienceForm = { specific: false, kyc: [], countries: '', accounts: '' };

/** Who the count is about: what the number in "N …" counts. */
export type AudienceUnit = 'accounts' | 'verified' | 'opted-in';
const countText = (n: number, unit: AudienceUnit): string =>
  unit === 'accounts'
    ? tn(n, '{n} account', '{n} accounts')
    : unit === 'verified'
      ? tn(n, '{n} verified user', '{n} verified users')
      : tn(n, '{n} opted-in user', '{n} opted-in users');

const kycLabel = (s: KycStatus): string =>
  ({
    not_started: tc('verification status', 'Not started'),
    in_progress: tc('verification status', 'In progress'),
    pending_review: tc('verification status', 'Pending review'),
    approved: tc('verification status', 'Approved'),
    rejected: tc('verification status', 'Rejected'),
  })[s];

const split = (s: string) =>
  s
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** The form as an audience, or the first problem with it. No filter at all = everyone. */
export function toAudience(f: AudienceForm): { ok: true; audience: Audience } | { ok: false; error: string } {
  if (!f.specific) return { ok: true, audience: {} };
  const countries = [...new Set(split(f.countries).map((c) => c.toUpperCase()))];
  const bad = countries.find((c) => !(c in COUNTRIES));
  if (bad)
    return {
      ok: false,
      error: t('"{code}" is not a country code we serve. Use two letters, for example BR or PT.', { code: bad.slice(0, 20) }),
    };
  const accountIds = [...new Set(split(f.accounts))];
  if (accountIds.length > 200) return { ok: false, error: t('Use at most 200 account ids.') };
  const badId = accountIds.find((a) => !/^acct_[A-Za-z0-9_-]{16,40}$/.test(a));
  if (badId) return { ok: false, error: t('"{id}" is not an account id (acct_…).', { id: badId.slice(0, 24) }) };
  return {
    ok: true,
    audience: {
      ...(f.kyc.length ? { kycStatus: f.kyc } : {}),
      ...(countries.length ? { countries } : {}),
      ...(accountIds.length ? { accountIds } : {}),
    },
  };
}

export function audienceToForm(a: Audience): AudienceForm {
  const specific = !!(a.kycStatus?.length || a.countries?.length || a.accountIds?.length);
  return { specific, kyc: a.kycStatus ?? [], countries: (a.countries ?? []).join(', '), accounts: (a.accountIds ?? []).join('\n') };
}

/**
 * Who it goes to, with the LIVE number of recipients (the same query the server uses to confirm the send). Filters are AND-ed.
 * `count` is supplied by the parent so the page can also use it in the confirmation.
 */
export function AudiencePicker({
  value,
  onChange,
  count,
  unit,
  error,
  disabled,
}: {
  value: AudienceForm;
  onChange: (v: AudienceForm) => void;
  count: number | null | 'error';
  unit: AudienceUnit;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(value.specific);
  useEffect(() => setOpen(value.specific), [value.specific]);
  const toggleKyc = (s: KycStatus) =>
    onChange({ ...value, kyc: value.kyc.includes(s) ? value.kyc.filter((x) => x !== s) : [...value.kyc, s] });
  return (
    <fieldset className="adm-audience" disabled={disabled}>
      <legend>{t('Audience')}</legend>
      <div className="row">
        <label className="adm-radio">
          <input type="radio" name="audience" checked={!open} onChange={() => onChange({ ...value, specific: false })} /> {t('Everyone')}
        </label>
        <label className="adm-radio">
          <input type="radio" name="audience" checked={open} onChange={() => onChange({ ...value, specific: true })} />{' '}
          {t('A specific audience')}
        </label>
        <output className="adm-count" aria-live="polite">
          {count === null ? t('Counting…') : count === 'error' ? t('Could not count') : countText(count, unit)}
        </output>
      </div>
      {open && (
        <div className="stack stack-3">
          <div className="adm-checks" role="group" aria-label={t('Verification status')}>
            {KYC_STATUSES.map((s) => (
              <Checkbox key={s} label={kycLabel(s)} checked={value.kyc.includes(s)} onChange={() => toggleKyc(s)} />
            ))}
          </div>
          <Input
            label={t('Countries')}
            hint={t('Two-letter codes separated by commas, for example BR, PT. Empty = any country.')}
            value={value.countries}
            onChange={(e) => onChange({ ...value, countries: e.target.value })}
            autoComplete="off"
            spellCheck={false}
          />
          <Textarea
            label={t('Account ids')}
            hint={t('One per line (acct_…), up to 200. Use it to reach specific merchants only. Empty = any account.')}
            rows={3}
            value={value.accounts}
            onChange={(e) => onChange({ ...value, accounts: e.target.value })}
            spellCheck={false}
          />
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
