import { useState, type ComponentProps, type FormEvent } from 'react';
import { KycDetailsRequestSchema, taxIdProblems, taxIdSpec, type KycDetailsRequest, type KycStateDto } from '@cashew/shared';
import { Banner, Button, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { countryName } from '../../lib/countries';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { saveDetails } from './api';
import { DateOfBirthField, parseIsoDate, toIsoDate, type DateParts } from './DateOfBirthField';
import { sharedText } from './sharedTexts';
import { StepShell } from './StepShell';
import { t } from '../../i18n';

type Values = Record<string, string>;

const INDIVIDUAL_KEYS = [
  'legalFirstName',
  'legalLastName',
  'taxId',
  'addressLine1',
  'addressLine2',
  'city',
  'state',
  'postalCode',
] as const;
const COMPANY_KEYS = [
  'legalName',
  'registrationNumber',
  'taxId',
  'website',
  'addressLine1',
  'addressLine2',
  'city',
  'state',
  'postalCode',
  'representativeFirstName',
  'representativeLastName',
  'representativeTitle',
] as const;
const OPTIONAL = new Set(['addressLine2', 'state', 'taxId', 'website']);

/** Builds the request body: trims, drops empty optional fields, adds the DOB. Exported for tests. */
export function buildDetailsPayload(type: 'individual' | 'company', values: Values, dob: DateParts) {
  const keys: readonly string[] = type === 'individual' ? INDIVIDUAL_KEYS : COMPANY_KEYS;
  const out: Record<string, string> = { businessType: type };
  for (const k of keys) {
    const v = (values[k] ?? '').trim();
    if (v || !OPTIONAL.has(k)) out[k] = v;
  }
  out[type === 'individual' ? 'dateOfBirth' : 'representativeDateOfBirth'] = toIsoDate(dob);
  return out;
}

/** `country` (ISO code) switches on the country's tax-ID rules (Brazil: a valid CPF / CNPJ): the same check as the API (`taxIdProblems`, shared). */
export function validateDetails(type: 'individual' | 'company', values: Values, dob: DateParts, country: string | null = null) {
  const payload = buildDetailsPayload(type, values, dob);
  const dobKey = type === 'individual' ? 'dateOfBirth' : 'representativeDateOfBirth';
  const r = validate(KycDetailsRequestSchema, payload);
  if (r.errors && !payload[dobKey]) r.errors[dobKey] = t('Select your full date of birth');
  // the tax-ID rule reads only its own field, so it can be reported together with the other problems of the form
  const tax = taxIdProblems(payload as unknown as KycDetailsRequest, country);
  if (Object.keys(tax).length) return { errors: { ...(r.errors ?? {}), ...tax } } as typeof r;
  return r;
}

export function DetailsStep({
  kyc,
  onSaved,
  onBack,
  onNext,
}: {
  kyc: KycStateDto;
  onSaved: (k: KycStateDto) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const type = kyc.businessType ?? 'individual';
  const echo = kyc.details && kyc.details.businessType === type ? kyc.details : {};
  const [values, setValues] = useState<Values>(() => ({ ...echo }));
  const [dob, setDob] = useState<DateParts>(() => parseIsoDate(echo[type === 'individual' ? 'dateOfBirth' : 'representativeDateOfBirth']));
  const [errors, setErrors] = useState<Values>({});
  const [formError, setFormError] = useState<string | null>(null);
  const country = kyc.country ? countryName(kyc.country) : '';
  const tax = taxIdSpec(kyc.country);
  const dobKey = type === 'individual' ? 'dateOfBirth' : 'representativeDateOfBirth';

  const set = (k: string) => (e: { target: { value: string } }) => {
    setValues((s) => ({ ...s, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: '' }));
  };
  const f = (k: string, label: string, extra: Partial<ComponentProps<typeof Input>> = {}) => (
    <Input
      label={label}
      name={k}
      value={values[k] ?? ''}
      onChange={set(k)}
      error={errors[k] || undefined}
      required={!OPTIONAL.has(k)}
      {...extra}
    />
  );

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const r = validateDetails(type, values, dob, kyc.country);
    if (r.errors) {
      setErrors(r.errors);
      setFormError(t('Please fix the highlighted fields.'));
      return;
    }
    setErrors({});
    try {
      onSaved(await saveDetails(r.data));
      onNext();
    } catch (e) {
      if (isApiError(e) && e.fields && Object.keys(e.fields).length) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  const address = (
    <>
      <p className="form-section">{country ? t('Registered address · {country}', { country }) : t('Registered address')}</p>
      <div className="span-2">{f('addressLine1', t('Address line 1'), { autoComplete: 'address-line1' })}</div>
      <div className="span-2">{f('addressLine2', t('Address line 2 (optional)'), { autoComplete: 'address-line2' })}</div>
      {f('city', t('City'), { autoComplete: 'address-level2' })}
      {f('state', t('State / region (optional)'), { autoComplete: 'address-level1' })}
      {f('postalCode', t('Postal code'), { autoComplete: 'postal-code' })}
    </>
  );

  return (
    <StepShell
      title={type === 'company' ? t('Company details') : t('Your legal details')}
      description={t('Use your details exactly as they appear on your official documents. We encrypt everything you enter here.')}
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
        autoComplete="off"
      >
        {formError && (
          <div style={{ marginBottom: 16 }}>
            <Banner tone="bad">{formError}</Banner>
          </div>
        )}
        <div className="form-grid">
          {type === 'individual' ? (
            <>
              <p className="form-section">{t('Personal')}</p>
              {f('legalFirstName', t('Legal first name'), { autoComplete: 'given-name' })}
              {f('legalLastName', t('Legal last name'), { autoComplete: 'family-name' })}
              <div className="span-2">
                <DateOfBirthField
                  label={t('Date of birth')}
                  prefix="dob"
                  value={dob}
                  onChange={(v) => {
                    setDob(v);
                    if (errors[dobKey]) setErrors((x) => ({ ...x, [dobKey]: '' }));
                  }}
                  error={errors[dobKey]}
                />
              </div>
              <div className="span-2">
                {f('taxId', sharedText(tax.individualTaxId.label), {
                  autoComplete: 'off',
                  spellCheck: false,
                  required: tax.individualTaxId.required,
                  placeholder: tax.individualTaxId.placeholder,
                  hint: kyc.steps.details
                    ? t('For your security we never show this again. Re-enter it to save changes.')
                    : sharedText(tax.individualTaxId.hint),
                })}
              </div>
              {address}
            </>
          ) : (
            <>
              <p className="form-section">{t('Company')}</p>
              <div className="span-2">{f('legalName', t('Legal company name'), { autoComplete: 'organization' })}</div>
              {f('registrationNumber', sharedText(tax.companyRegistration.label), {
                autoComplete: 'off',
                spellCheck: false,
                placeholder: tax.companyRegistration.placeholder,
                hint: kyc.steps.details
                  ? t('For your security we never show this again. Re-enter it to save changes.')
                  : kyc.country === 'BR'
                    ? sharedText(tax.companyRegistration.hint)
                    : t('Your company number, e.g. HRB 12345 or 12-3456789.'),
              })}
              {f('taxId', sharedText(tax.companyTaxId.label), {
                autoComplete: 'off',
                spellCheck: false,
                hint: sharedText(tax.companyTaxId.hint),
              })}
              <div className="span-2">
                {f('website', t('Website (optional)'), {
                  type: 'url',
                  autoComplete: 'url',
                  inputMode: 'url',
                  autoCapitalize: 'none',
                  placeholder: 'https://example.com',
                })}
              </div>
              {address}
              <p className="form-section">{t('Legal representative')}</p>
              {f('representativeFirstName', t('First name'), { autoComplete: 'given-name' })}
              {f('representativeLastName', t('Last name'), { autoComplete: 'family-name' })}
              <div className="span-2">
                {f('representativeTitle', t('Job title'), { autoComplete: 'organization-title', placeholder: t('e.g. Director') })}
              </div>
              <div className="span-2">
                <DateOfBirthField
                  label={t('Date of birth')}
                  prefix="rep-dob"
                  value={dob}
                  onChange={(v) => {
                    setDob(v);
                    if (errors[dobKey]) setErrors((x) => ({ ...x, [dobKey]: '' }));
                  }}
                  error={errors[dobKey]}
                />
              </div>
            </>
          )}
        </div>
        <div className="step-actions">
          <Button onClick={onBack}>{t('Back')}</Button>
          <div className="row">
            {kyc.steps.details && <Button onClick={onNext}>{t('Continue without changes')}</Button>}
            <Button type="submit" variant="primary" loading={pending} loadingLabel={t('Saving…')}>
              {t('Save and continue')}
            </Button>
          </div>
        </div>
      </form>
    </StepShell>
  );
}
