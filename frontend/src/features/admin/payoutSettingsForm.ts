import {
  BRL_RATE_MAX_PPM,
  BRL_RATE_MIN_PPM,
  FX_RATE_MAX_PPM,
  FX_RATE_MIN_PPM,
  PAYOUT_FEE_MAX_USD,
  PAYOUT_LIMIT_BOUNDS,
  PAYOUT_MIN_MAX,
  PAUSE_MAX_HOURS,
  formatRate,
  parseMajorToMinor,
  parseRate,
  type AdminPayoutSettingsDto,
  type AdminPayoutSettingsUpdate,
} from '@cashew/shared';
import { minorToMajor } from '../payments/money';
import { t } from '../../i18n';

/** The platform's withdrawal terms as the form holds them: text, in the units people type (dollars, a rate like 1.0850, hours). */
export interface SettingsForm {
  fee: string;
  minUsd: string;
  minEur: string;
  minBrl: string;
  rate: string;
  brlRate: string;
  maxWithdrawal: string;
  maxDaily: string;
  cooloff: string;
  pause: string;
}

export const toForm = (s: AdminPayoutSettingsDto): SettingsForm => ({
  fee: minorToMajor(s.feeUsd),
  minUsd: minorToMajor(s.minUsd),
  minEur: minorToMajor(s.minEur),
  minBrl: minorToMajor(s.minBrl),
  rate: s.eurUsdRatePpm === null ? '' : formatRate(s.eurUsdRatePpm),
  brlRate: s.brlUsdRatePpm === null ? '' : formatRate(s.brlUsdRatePpm),
  maxWithdrawal: minorToMajor(s.maxWithdrawalUsd),
  maxDaily: minorToMajor(s.maxDailyUsd),
  cooloff: String(s.walletCooloffHours),
  pause: String(s.securityPauseHours),
});

const money = (label: string, text: string, min: number, max: number, errors: Record<string, string>, key: string): number | null => {
  const minor = parseMajorToMinor(text);
  if (minor === null) errors[key] = t('{label}: use numbers only, with at most 2 decimals', { label });
  else if (minor < min || minor > max)
    errors[key] = t('{label} must be between {min} and {max}', { label, min: minorToMajor(min), max: minorToMajor(max) });
  else return minor;
  return null;
};
const hours = (label: string, text: string, errors: Record<string, string>, key: string): number | null => {
  const n = /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > PAUSE_MAX_HOURS) {
    errors[key] = t('{label}: a whole number of hours from 0 to {max} (0 = off)', { label, max: PAUSE_MAX_HOURS });
    return null;
  }
  return n;
};

/** Validates the form with the same bounds as the API. `current` keeps the stored rate when the field is left as it was. */
export function parseForm(
  f: SettingsForm,
  current: AdminPayoutSettingsDto,
): { ok: true; body: AdminPayoutSettingsUpdate } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const feeUsd = money(t('The fee'), f.fee, 0, PAYOUT_FEE_MAX_USD, errors, 'fee');
  const minUsd = money(t('The USD minimum'), f.minUsd, 100, PAYOUT_MIN_MAX, errors, 'minUsd');
  const minEur = money(t('The EUR minimum'), f.minEur, 100, PAYOUT_MIN_MAX, errors, 'minEur');
  const minBrl = money(t('The BRL minimum'), f.minBrl, 100, PAYOUT_MIN_MAX, errors, 'minBrl');
  const maxWithdrawalUsd = money(
    t('The limit of one withdrawal'),
    f.maxWithdrawal,
    PAYOUT_LIMIT_BOUNDS.min,
    PAYOUT_LIMIT_BOUNDS.max,
    errors,
    'maxWithdrawal',
  );
  const maxDailyUsd = money(t('The daily limit'), f.maxDaily, PAYOUT_LIMIT_BOUNDS.min, PAYOUT_LIMIT_BOUNDS.max, errors, 'maxDaily');
  if (maxWithdrawalUsd !== null && maxDailyUsd !== null && maxDailyUsd < maxWithdrawalUsd)
    errors.maxDaily = t('The daily limit cannot be below the limit of one withdrawal');
  const walletCooloffHours = hours(t('The waiting time for a new wallet'), f.cooloff, errors, 'cooloff');
  const securityPauseHours = hours(t('The pause after a security change'), f.pause, errors, 'pause');
  let eurUsdRatePpm: number | undefined;
  if (f.rate.trim()) {
    const ppm = parseRate(f.rate);
    if (ppm === null || ppm < FX_RATE_MIN_PPM || ppm > FX_RATE_MAX_PPM)
      errors.rate = t('Enter the rate as USD per 1 EUR, for example 1.0850 (between 0.10 and 10)');
    else if (ppm !== current.eurUsdRatePpm) eurUsdRatePpm = ppm; // only a changed rate is sent (and recorded)
  } else if (current.eurUsdRatePpm === null) {
    /* still not set: EUR balances stay blocked until it is */
  } else errors.rate = t('The rate cannot be cleared. Enter the new rate instead.');
  let brlUsdRatePpm: number | undefined;
  if (f.brlRate.trim()) {
    const ppm = parseRate(f.brlRate);
    if (ppm === null || ppm < BRL_RATE_MIN_PPM || ppm > BRL_RATE_MAX_PPM)
      errors.brlRate = t('Enter the rate as USD per 1 BRL, for example 0.1800 (between 0.01 and 10)');
    else if (ppm !== current.brlUsdRatePpm) brlUsdRatePpm = ppm; // only a changed rate is sent (and recorded)
  } else if (current.brlUsdRatePpm === null) {
    /* still not set: BRL balances stay blocked until it is */
  } else errors.brlRate = t('The rate cannot be cleared. Enter the new rate instead.');
  if (
    Object.keys(errors).length ||
    feeUsd === null ||
    minUsd === null ||
    minEur === null ||
    minBrl === null ||
    maxWithdrawalUsd === null ||
    maxDailyUsd === null ||
    walletCooloffHours === null ||
    securityPauseHours === null
  )
    return { ok: false, errors };
  return {
    ok: true,
    body: {
      feeUsd,
      minUsd,
      minEur,
      minBrl,
      maxWithdrawalUsd,
      maxDailyUsd,
      walletCooloffHours,
      securityPauseHours,
      ...(eurUsdRatePpm !== undefined ? { eurUsdRatePpm } : {}),
      ...(brlUsdRatePpm !== undefined ? { brlUsdRatePpm } : {}),
    },
  };
}
