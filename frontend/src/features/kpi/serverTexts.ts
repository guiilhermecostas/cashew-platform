import { msg } from '../../i18n';

/**
 * The sentences the SERVER writes for the Insights card (backend/src/modules/kpi/insights.ts), with `{x}` where it puts a number. They are English text with values
 * inside, so they are translated by pattern (`tServer`). Listed here so the extraction check sees them; `serverTexts.test.ts` keeps them in step with the server's
 * templates (the weekday and the decline reason are spelled out: they come from lists of the shared package).
 */
export const INSIGHT_SENTENCES = [
  msg('Sales volume is up {x}% vs the previous period.'),
  msg('Sales volume is down {x}% vs the previous period.'),
  msg('Approval rate rose {x} pts vs the previous period ({y}% now).'),
  msg('Approval rate fell {x} pts vs the previous period ({y}% now).'),
  msg('Approval rate is steady at {x}%.'),
  msg('{x}% of payment attempts were approved.'),
  msg('Most sales happen between {from} and {to} ({x}% of approved payments).'),
  msg('Refunds are {x}% of sales volume ({n} refund).'),
  msg('Refunds are {x}% of sales volume ({n} refunds).'),
  msg('{x}% of your customers paid more than once in this period.'),
  msg('Your best day is Monday ({x}% of volume).'),
  msg('Your best day is Tuesday ({x}% of volume).'),
  msg('Your best day is Wednesday ({x}% of volume).'),
  msg('Your best day is Thursday ({x}% of volume).'),
  msg('Your best day is Friday ({x}% of volume).'),
  msg('Your best day is Saturday ({x}% of volume).'),
  msg('Your best day is Sunday ({x}% of volume).'),
  msg('Declined by the card issuer is the most common reason for rejected payments ({x}%).'),
  msg('Insufficient funds is the most common reason for rejected payments ({x}%).'),
  msg('Expired card is the most common reason for rejected payments ({x}%).'),
  msg('Incorrect security code is the most common reason for rejected payments ({x}%).'),
  msg('Incorrect card number is the most common reason for rejected payments ({x}%).'),
  msg('Flagged as high risk is the most common reason for rejected payments ({x}%).'),
  msg('Temporary processing error is the most common reason for rejected payments ({x}%).'),
  msg('Other reasons is the most common reason for rejected payments ({x}%).'),
] as const;
