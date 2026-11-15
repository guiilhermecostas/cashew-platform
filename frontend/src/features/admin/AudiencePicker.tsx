import { useEffect, useState } from 'react';
import { COUNTRIES, KYC_STATUSES, type Audience, type KycStatus } from '@cashew/shared';
import { Checkbox, Input, Textarea } from '../../components/ui';
import { formatNumber, humanize } from '../../lib/format';

/** What the picker edits: plain strings, turned into an `Audience` only when valid (the server validates again, strictly). */
export interface AudienceForm {
  specific: boolean;
  kyc: KycStatus[];
  countries: string;
  accounts: string;
}
export const EMPTY_AUDIENCE: AudienceForm = { specific: false, kyc: [], countries: '', accounts: '' };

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
  if (bad) return { ok: false, error: `"${bad.slice(0, 20)}" is not a country code we serve. Use two letters, for example BR or PT.` };
  const accountIds = [...new Set(split(f.accounts))];
  if (accountIds.length > 200) return { ok: false, error: 'Use at most 200 account ids.' };
  const badId = accountIds.find((a) => !/^acct_[A-Za-z0-9_-]{16,40}$/.test(a));
  if (badId) return { ok: false, error: `"${badId.slice(0, 24)}" is not an account id (acct_…).` };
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
  countLabel,
  error,
  disabled,
}: {
  value: AudienceForm;
  onChange: (v: AudienceForm) => void;
  count: number | null | 'error';
  countLabel: string;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(value.specific);
  useEffect(() => setOpen(value.specific), [value.specific]);
  const toggleKyc = (s: KycStatus) =>
    onChange({ ...value, kyc: value.kyc.includes(s) ? value.kyc.filter((x) => x !== s) : [...value.kyc, s] });
  return (
    <fieldset className="adm-audience" disabled={disabled}>
      <legend>Audience</legend>
      <div className="row">
        <label className="adm-radio">
          <input type="radio" name="audience" checked={!open} onChange={() => onChange({ ...value, specific: false })} /> Everyone
        </label>
        <label className="adm-radio">
          <input type="radio" name="audience" checked={open} onChange={() => onChange({ ...value, specific: true })} /> A specific audience
        </label>
        <output className="adm-count" aria-live="polite">
          {count === null ? 'Counting…' : count === 'error' ? 'Could not count' : `${formatNumber(count)} ${countLabel}`}
        </output>
      </div>
      {open && (
        <div className="stack stack-3">
          <div className="adm-checks" role="group" aria-label="Verification status">
            {KYC_STATUSES.map((s) => (
              <Checkbox key={s} label={humanize(s)} checked={value.kyc.includes(s)} onChange={() => toggleKyc(s)} />
            ))}
          </div>
          <Input
            label="Countries"
            hint="Two-letter codes separated by commas, for example BR, PT. Empty = any country."
            value={value.countries}
            onChange={(e) => onChange({ ...value, countries: e.target.value })}
            autoComplete="off"
            spellCheck={false}
          />
          <Textarea
            label="Account ids"
            hint="One per line (acct_…), up to 200. Use it to reach specific merchants only. Empty = any account."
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
