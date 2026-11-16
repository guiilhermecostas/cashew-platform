import type { Audience } from '@cashew/shared';
import type { Db } from '../../db/client.js';

/**
 * Who a notification or a campaign goes to. ONE place builds the WHERE clause, so the live count shown to staff, the confirmation they type and the
 * rows that are actually created can never disagree. Every value is a bound parameter: nothing from the filter is ever part of the SQL text.
 * Filters are AND-ed; a list inside a filter is OR-ed; no filter at all = everyone. `a` is the accounts alias.
 */
export function accountFilter(f: Audience): { where: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (f.kycStatus?.length) {
    parts.push('a.kyc_status = ANY(?::text[])');
    params.push(f.kycStatus);
  }
  if (f.countries?.length) {
    parts.push('a.kyc_country = ANY(?::text[])');
    params.push(f.countries);
  }
  if (f.accountIds?.length) {
    parts.push('a.id = ANY(?::text[])');
    params.push(f.accountIds);
  }
  return { where: parts.length ? parts.join(' AND ') : 'TRUE', params };
}

/** The audience as stored in the history (parsed defensively: a damaged value is "everyone filter-less" only for display, never used to send). */
export const parseAudience = (raw: string | null): Audience => {
  try {
    const v = JSON.parse(raw ?? '{}') as Audience;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

/** Accounts in the audience (in-app notifications are per account). */
export async function countAccounts(db: Db, f: Audience): Promise<number> {
  const { where, params } = accountFilter(f);
  const r = await db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM accounts a WHERE ${where}`, ...(params as never[]));
  return Number(r?.n ?? 0);
}

/** The rule of consent, in SQL: a verified e-mail and, for MARKETING only, an opt-in that is newer than any opt-out. `u` = users. */
export const consentWhere = (type: 'marketing' | 'service'): string =>
  type === 'marketing'
    ? 'u.disabled_at IS NULL AND u.email_verified_at IS NOT NULL AND u.marketing_opt_in_at IS NOT NULL AND (u.marketing_opt_out_at IS NULL OR u.marketing_opt_out_at < u.marketing_opt_in_at)'
    : 'u.disabled_at IS NULL AND u.email_verified_at IS NOT NULL';

/** Users who would receive a campaign right now. */
export async function countUsers(db: Db, f: Audience, type: 'marketing' | 'service'): Promise<number> {
  const { where, params } = accountFilter(f);
  const r = await db.one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM users u JOIN accounts a ON a.id = u.account_id WHERE ${where} AND ${consentWhere(type)}`,
    ...(params as never[]),
  );
  return Number(r?.n ?? 0);
}
