/**
 * Where merchants are sent when they need help. Defined ONCE and used everywhere the platform tells somebody to "contact support": the blocked-account
 * banner, the API error message, the e-mails and the developer docs. Change it here only.
 */
export const SUPPORT_EMAIL = 'support@cajusub.com.br';

/** The message of the `account_blocked` error (HTTP 403): the same words on every surface that refuses a blocked account. */
export const ACCOUNT_BLOCKED_MESSAGE = `This account is blocked. Contact ${SUPPORT_EMAIL}.`;
