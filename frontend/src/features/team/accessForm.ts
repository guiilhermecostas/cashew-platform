import { FULL_ACCESS_CONFIRMATION, emailSchema, isFullTeamAccess, type TeamPermission } from '@cashew/shared';
import { isApiError } from '../../lib/api';
import { t } from '../../i18n';

/** The pure part of the invite, edit and remove dialogs: what is checked before anything is sent, and how a server answer reaches the fields. */
export interface AccessErrors {
  email?: string;
  permissions?: string;
  confirm?: string;
  code?: string;
}
export interface AccessForm {
  email: string;
  permissions: TeamPermission[];
  confirm: string;
  code: string;
}
export const emptyAccessForm = (permissions: TeamPermission[] = [], email = ''): AccessForm => ({
  email,
  permissions,
  confirm: '',
  code: '',
});

export function validateAccessForm(f: AccessForm, opts: { needEmail: boolean; needPermissions?: boolean }): AccessErrors {
  const e: AccessErrors = {};
  if (opts.needEmail) {
    const r = emailSchema.safeParse(f.email);
    if (!r.success) e.email = f.email.trim() ? t('Enter a valid e-mail address') : t('Enter the e-mail address of the person to invite');
  }
  if (opts.needPermissions !== false) {
    if (f.permissions.length === 0) e.permissions = t('Choose at least one permission');
    if (isFullTeamAccess(f.permissions) && f.confirm.trim() !== FULL_ACCESS_CONFIRMATION)
      e.confirm = t('Type {word} to confirm', { word: FULL_ACCESS_CONFIRMATION });
  }
  if (!/^\d{6}$/.test(f.code.trim())) e.code = t('Enter the 6-digit code from your authenticator app');
  return e;
}

/** The body of the request (the typed word is sent only for full access). */
export const accessBody = (f: AccessForm) => ({
  permissions: f.permissions,
  totpCode: f.code.trim(),
  ...(isFullTeamAccess(f.permissions) ? { confirmFullAccess: f.confirm.trim() } : {}),
});

export interface Explained {
  message: string;
  errors: AccessErrors;
  /** A wrong or spent code is never reusable: the field is emptied. */
  clearCode: boolean;
  /** The person has not turned on two-step verification: the form cannot work until they do. */
  needsTwoStep: boolean;
}

/** A failed request: the message to show, the errors to put next to fields, and what to do with the code field. */
export function explainAccessError(e: unknown): Explained {
  if (!isApiError(e)) return { message: t('Something went wrong. Please try again.'), errors: {}, clearCode: false, needsTwoStep: false };
  const f = e.fields ?? {};
  const errors: AccessErrors = {
    ...(f.email ? { email: f.email } : {}),
    ...(f.permissions ? { permissions: f.permissions } : {}),
    ...(f.confirmFullAccess ? { confirm: f.confirmFullAccess } : {}),
    ...(f.totpCode ? { code: f.totpCode } : {}),
  };
  if (e.code === 'code_invalid' || e.code === 'mfa_invalid' || e.code === 'account_locked') errors.code = e.message;
  if (e.code === 'mfa_required') return { message: e.message, errors, clearCode: false, needsTwoStep: true };
  if (e.status === 429) return { message: e.message, errors, clearCode: false, needsTwoStep: false };
  return {
    message: e.message,
    errors,
    clearCode: e.code === 'code_invalid' || e.code === 'mfa_invalid' || !!f.totpCode,
    needsTwoStep: false,
  };
}
