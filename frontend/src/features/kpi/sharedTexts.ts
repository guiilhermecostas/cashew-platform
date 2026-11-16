import { KPI_DECLINE_LABELS, KPI_DECLINE_REASONS, KPI_WEEKDAYS, KPI_WEEKDAYS_SHORT, type KpiDeclineReason } from '@cashew/shared';
import { msg, t } from '../../i18n';

/**
 * English texts that live in `shared/kpi.ts`, listed here so they are translated where they are shown (`sharedTexts.test.ts` fails when the shared
 * source has a text that is not listed here, or one that changed).
 */
const WEEKDAYS = [msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday'), msg('Sunday')] as const;
const WEEKDAYS_SHORT = [msg('Mon'), msg('Tue'), msg('Wed'), msg('Thu'), msg('Fri'), msg('Sat'), msg('Sun')] as const;
export const WEEKDAY_SOURCE = { long: WEEKDAYS, short: WEEKDAYS_SHORT, sharedLong: KPI_WEEKDAYS, sharedShort: KPI_WEEKDAYS_SHORT };
/** Monday-first, like the `weekdays` array of the report (index 0 = Monday). */
export const weekdayName = (i: number): string => t(WEEKDAYS[i]!);
export const weekdayShort = (i: number): string => t(WEEKDAYS_SHORT[i]!);

const DECLINES: Record<KpiDeclineReason, string> = {
  declined: msg('Declined by the card issuer'),
  insufficient_funds: msg('Insufficient funds'),
  expired_card: msg('Expired card'),
  incorrect_cvc: msg('Incorrect security code'),
  incorrect_number: msg('Incorrect card number'),
  suspected_fraud: msg('Flagged as high risk'),
  processing_error: msg('Temporary processing error'),
  other: msg('Other reasons'),
};
export const DECLINE_SOURCE = { listed: DECLINES, shared: KPI_DECLINE_LABELS, reasons: KPI_DECLINE_REASONS };
export const declineLabel = (r: KpiDeclineReason): string => t(DECLINES[r]);
