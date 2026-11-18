import { ACQUIRER_LIVE_CONFIRMATION, stripeKeyProblems, type AcquirerKeysRequest, type Mode } from '@cashew/shared';
import { isApiError } from '../../lib/api';
import { t } from '../../i18n';

/** What the "Configure keys" dialog holds. Cleared when the dialog closes and after a save; never written anywhere. */
export interface KeysForm {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  code: string;
  confirm: string;
}
export const emptyKeysForm = (): KeysForm => ({ secretKey: '', publishableKey: '', webhookSecret: '', code: '', confirm: '' });
export type KeysField = keyof KeysForm;
export type KeysErrors = Partial<Record<KeysField, string>>;

/**
 * The same rules as the server (they come from @cashew/shared): shape of each key for the mode, no test key in live and the other way round, no
 * placeholder, the live confirmation word, and a 6-digit authenticator code. `webhookOptional` when replacing keys that are already saved:
 * the stored signing secret is kept if the new keys belong to the same account (the server decides).
 */
export function validateKeysForm(mode: Mode, f: KeysForm, opts: { webhookOptional: boolean }): KeysErrors {
  const errors: KeysErrors = {};
  const problems = stripeKeyProblems(mode, {
    secretKey: f.secretKey.trim(),
    publishableKey: f.publishableKey.trim(),
    webhookSecret: f.webhookSecret.trim() || undefined,
  });
  if (problems.secretKey) errors.secretKey = problems.secretKey;
  if (problems.publishableKey) errors.publishableKey = problems.publishableKey;
  if (problems.webhookSecret) errors.webhookSecret = problems.webhookSecret;
  else if (!f.webhookSecret.trim() && !opts.webhookOptional) errors.webhookSecret = t('Enter the webhook signing secret');
  if (mode === 'live' && f.confirm.trim() !== ACQUIRER_LIVE_CONFIRMATION)
    errors.confirm = t('Type {ACQUIRER_LIVE_CONFIRMATION} to confirm', { ACQUIRER_LIVE_CONFIRMATION });
  if (!/^\d{6}$/.test(f.code.trim())) errors.code = t('Enter the 6-digit code from your authenticator app');
  return errors;
}

/** The request body. Empty optional fields are left out (the server then keeps the stored webhook secret when it can). */
export function toRequest(mode: Mode, f: KeysForm): AcquirerKeysRequest {
  const webhookSecret = f.webhookSecret.trim();
  return {
    secretKey: f.secretKey.trim(),
    publishableKey: f.publishableKey.trim(),
    ...(webhookSecret ? { webhookSecret } : {}),
    totpCode: f.code.trim(),
    ...(mode === 'live' ? { confirm: f.confirm.trim() } : {}),
  };
}

/**
 * Turns the server's refusal into field errors and a message. A wrong authenticator code is a code problem (and the code is cleared), a validation
 * answer names the fields, the lockout and "Stripe could not be reached" are shown as they are.
 */
export function explain(e: unknown): { errors: KeysErrors; message: string | null; clearCode: boolean } {
  if (!isApiError(e)) return { errors: {}, message: t('Something went wrong. Please try again.'), clearCode: true };
  if (e.code === 'mfa_invalid')
    return { errors: { code: t('That code is not valid. Wait for the next one and try again.') }, message: null, clearCode: true };
  if (e.code === 'account_locked' || e.code === 'rate_limited') return { errors: {}, message: e.message, clearCode: true };
  if (e.code === 'validation_error' && e.fields) {
    const known: KeysErrors = {};
    for (const k of ['secretKey', 'publishableKey', 'webhookSecret', 'confirm'] as const) if (e.fields[k]) known[k] = e.fields[k];
    if (e.fields.totpCode) known.code = e.fields.totpCode;
    return {
      errors: known,
      message: Object.keys(known).length ? null : e.message,
      clearCode: Object.keys(known).length === 0 || !!e.fields.totpCode,
    };
  }
  return { errors: {}, message: e.message, clearCode: true };
}
