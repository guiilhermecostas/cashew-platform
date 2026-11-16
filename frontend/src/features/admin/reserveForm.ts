import { RESERVE_LIMITS, RESERVE_LOCK_CONFIRMATION, parseMajorToMinor } from '@cashew/shared';
import { isApiError } from '../../lib/api';

/** The pure part of the release and lock dialogs: what is checked before anything is sent, and how a server answer reaches the fields. */
export interface ReserveFormErrors {
  amount?: string;
  note?: string;
  reason?: string;
  confirm?: string;
  code?: string;
}

export const CODE = /^\d{6}$/;
export const NEED_CODE = 'Enter the 6-digit code from your authenticator app';

/** An empty amount = everything held. Otherwise a positive amount that is not more than what is held (both in minor units). */
export function validateReleaseForm(
  f: { amount: string; code: string; note: string },
  opts: { partial: boolean; held: number },
): ReserveFormErrors {
  const e: ReserveFormErrors = {};
  if (opts.partial && f.amount.trim()) {
    const minor = parseMajorToMinor(f.amount);
    if (minor === null || minor < 1) e.amount = 'Enter an amount like 25.00, or leave it empty to release everything held';
    else if (minor > opts.held) e.amount = 'That is more than is held';
  }
  if (f.note.trim().length > RESERVE_LIMITS.noteMaxChars) e.note = `At most ${RESERVE_LIMITS.noteMaxChars} characters`;
  if (!CODE.test(f.code.trim())) e.code = NEED_CODE;
  return e;
}

export function validateLockForm(f: { reason: string; confirm: string; code: string }): ReserveFormErrors {
  const e: ReserveFormErrors = {};
  const reason = f.reason.trim();
  if (reason.length < 10) e.reason = 'Say why (at least 10 characters)';
  else if (reason.length > RESERVE_LIMITS.noteMaxChars) e.reason = `At most ${RESERVE_LIMITS.noteMaxChars} characters`;
  if (f.confirm.trim() !== RESERVE_LOCK_CONFIRMATION) e.confirm = `Type ${RESERVE_LOCK_CONFIRMATION} to confirm`;
  if (!CODE.test(f.code.trim())) e.code = NEED_CODE;
  return e;
}

/** A failed request: the message to show, the errors for the fields, and whether the code field must be emptied (a spent or wrong code is never reusable). */
export function explainReserveError(e: unknown): { message: string; errors: ReserveFormErrors; clearCode: boolean } {
  if (!isApiError(e)) return { message: 'Something went wrong. Please try again.', errors: {}, clearCode: false };
  const f = e.fields ?? {};
  const errors: ReserveFormErrors = {
    ...(f.amount ? { amount: f.amount } : {}),
    ...(f.note ? { note: f.note } : {}),
    ...(f.reason ? { reason: f.reason } : {}),
    ...(f.confirm ? { confirm: f.confirm } : {}),
    ...(f.totpCode ? { code: f.totpCode } : {}),
  };
  if (e.code === 'mfa_invalid' || e.code === 'account_locked') errors.code = e.message;
  if (e.status === 429) return { message: e.message, errors, clearCode: false };
  return { message: e.message, errors, clearCode: e.code === 'mfa_invalid' || !!f.totpCode };
}
