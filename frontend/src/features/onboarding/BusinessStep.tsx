import { useState, type FormEvent } from 'react';
import { BUSINESS_TYPES, KycBusinessStepSchema, type BusinessType, type KycStateDto } from '@cashew/shared';
import { Banner, Button, Select } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { countryCodesSorted, countryName } from '../../lib/countries';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { saveBusiness } from './api';
import { StepShell } from './StepShell';
import { msg, t } from '../../i18n';

const TYPE_COPY: Record<BusinessType, { title: string; text: string }> = {
  individual: { title: msg('Individual'), text: msg('Freelancer or sole trader, selling under your own name.') },
  company: { title: msg('Company'), text: msg('A registered business such as an LLC, GmbH, SAS or Ltd.') },
};

export function BusinessStep({ kyc, onSaved, onNext }: { kyc: KycStateDto; onSaved: (k: KycStateDto) => void; onNext: () => void }) {
  const [type, setType] = useState<BusinessType | ''>(kyc.businessType ?? '');
  const [country, setCountry] = useState<string>(kyc.country ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const typeChanged = kyc.steps.details && kyc.businessType !== null && type !== '' && type !== kyc.businessType;

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const parsed = validate(KycBusinessStepSchema, { businessType: type, country });
    if (parsed.errors) {
      setErrors({
        businessType: parsed.errors.businessType ? t('Choose how you operate') : '',
        country: parsed.errors.country ? t('Choose your country') : '',
      });
      return;
    }
    setErrors({});
    try {
      onSaved(await saveBusiness(parsed.data));
      onNext();
    } catch (e) {
      if (isApiError(e) && e.fields) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  return (
    <StepShell
      title={t('Tell us about your business')}
      description={t(
        'This decides which details and documents we need next. It takes about 5 minutes in total, and you can pick up where you left off.',
      )}
    >
      <form
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        {formError && <Banner tone="bad">{formError}</Banner>}
        <fieldset className="choice-grid" aria-describedby={errors.businessType ? 'bt-err' : undefined}>
          <legend>{t('I operate as')}</legend>
          {BUSINESS_TYPES.map((bt) => (
            <label key={bt} className="choice">
              <input
                type="radio"
                name="businessType"
                value={bt}
                checked={type === bt}
                onChange={() => {
                  setType(bt);
                  setErrors((x) => ({ ...x, businessType: '' }));
                }}
              />
              <b>{t(TYPE_COPY[bt].title)}</b>
              <span>{t(TYPE_COPY[bt].text)}</span>
            </label>
          ))}
        </fieldset>
        {errors.businessType && (
          <div id="bt-err" role="alert" className="field-error">
            {errors.businessType}
          </div>
        )}
        {typeChanged && (
          <Banner tone="warn">
            {t('Changing this will clear the legal details you already saved. You will enter them again in the next step.')}
          </Banner>
        )}
        <Select
          label={t('Country of residence or registration')}
          name="country"
          autoComplete="country"
          value={country}
          placeholder={t('Choose a country…')}
          onChange={(e) => {
            setCountry(e.target.value);
            setErrors((x) => ({ ...x, country: '' }));
          }}
          error={errors.country || undefined}
          required
          options={countryCodesSorted().map((c) => ({ value: c, label: countryName(c) }))}
          hint={t('Available in most countries. A few are restricted by international sanctions.')}
        />
        <div className="step-actions">
          <span />
          <Button type="submit" variant="primary" loading={pending} loadingLabel={t('Saving…')}>
            {t('Save and continue')}
          </Button>
        </div>
      </form>
    </StepShell>
  );
}
