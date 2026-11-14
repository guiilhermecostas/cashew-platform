import { useState, type ComponentProps, type FormEvent } from 'react';
import { COUNTRIES, KycDetailsRequestSchema, taxIdProblems, taxIdSpec, type KycDetailsRequest, type KycStateDto } from '@cashew/shared';
import { Banner, Button, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { saveDetails } from './api';
import { DateOfBirthField, parseIsoDate, toIsoDate, type DateParts } from './DateOfBirthField';
import { StepShell } from './StepShell';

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
  if (r.errors && !payload[dobKey]) r.errors[dobKey] = 'Select your full date of birth';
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
  const country = kyc.country ? COUNTRIES[kyc.country] : '';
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
      setFormError('Please fix the highlighted fields.');
      return;
    }
    setErrors({});
    try {
      onSaved(await saveDetails(r.data));
      onNext();
    } catch (e) {
      if (isApiError(e) && e.fields && Object.keys(e.fields).length) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : 'Something went wrong. Please try again.');
    }
  });

  const address = (
    <>
      <p className="form-section">Registered address{country ? ` · ${country}` : ''}</p>
      <div className="span-2">{f('addressLine1', 'Address line 1', { autoComplete: 'address-line1' })}</div>
      <div className="span-2">{f('addressLine2', 'Address line 2 (optional)', { autoComplete: 'address-line2' })}</div>
      {f('city', 'City', { autoComplete: 'address-level2' })}
      {f('state', 'State / region (optional)', { autoComplete: 'address-level1' })}
      {f('postalCode', 'Postal code', { autoComplete: 'postal-code' })}
    </>
  );

  return (
    <StepShell
      title={type === 'company' ? 'Company details' : 'Your legal details'}
      description="Use your details exactly as they appear on your official documents. We encrypt everything you enter here."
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
              <p className="form-section">Personal</p>
              {f('legalFirstName', 'Legal first name', { autoComplete: 'given-name' })}
              {f('legalLastName', 'Legal last name', { autoComplete: 'family-name' })}
              <div className="span-2">
                <DateOfBirthField
                  label="Date of birth"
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
                {f('taxId', tax.individualTaxId.label, {
                  autoComplete: 'off',
                  spellCheck: false,
                  required: tax.individualTaxId.required,
                  placeholder: tax.individualTaxId.placeholder,
                  hint: kyc.steps.details
                    ? 'For your security we never show this again. Re-enter it to save changes.'
                    : tax.individualTaxId.hint,
                })}
              </div>
              {address}
            </>
          ) : (
            <>
              <p className="form-section">Company</p>
              <div className="span-2">{f('legalName', 'Legal company name', { autoComplete: 'organization' })}</div>
              {f('registrationNumber', tax.companyRegistration.label, {
                autoComplete: 'off',
                spellCheck: false,
                placeholder: tax.companyRegistration.placeholder,
                hint: kyc.steps.details
                  ? 'For your security we never show this again. Re-enter it to save changes.'
                  : kyc.country === 'BR'
                    ? tax.companyRegistration.hint
                    : 'Your company number, e.g. HRB 12345 or 12-3456789.',
              })}
              {f('taxId', tax.companyTaxId.label, { autoComplete: 'off', spellCheck: false, hint: tax.companyTaxId.hint })}
              <div className="span-2">
                {f('website', 'Website (optional)', {
                  type: 'url',
                  autoComplete: 'url',
                  inputMode: 'url',
                  autoCapitalize: 'none',
                  placeholder: 'https://example.com',
                })}
              </div>
              {address}
              <p className="form-section">Legal representative</p>
              {f('representativeFirstName', 'First name', { autoComplete: 'given-name' })}
              {f('representativeLastName', 'Last name', { autoComplete: 'family-name' })}
              <div className="span-2">
                {f('representativeTitle', 'Job title', { autoComplete: 'organization-title', placeholder: 'e.g. Director' })}
              </div>
              <div className="span-2">
                <DateOfBirthField
                  label="Date of birth"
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
          <Button onClick={onBack}>Back</Button>
          <div className="row">
            {kyc.steps.details && <Button onClick={onNext}>Continue without changes</Button>}
            <Button type="submit" variant="primary" loading={pending} loadingLabel="Saving…">
              Save and continue
            </Button>
          </div>
        </div>
      </form>
    </StepShell>
  );
}
