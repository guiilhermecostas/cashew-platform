import type { MbwayDto, MbwayFailureCode, MbwayStatus, OfferedMethod } from '@cashew/shared';

/**
 * The columns of a checkout session's LATEST MB WAY attempt, joined onto every session query (see SELECT_SESSION in service.ts). A leaf module:
 * it imports nothing from the checkout code, so the outbound webhooks and the service can both use it without an import cycle.
 */
export const MBWAY_LATERAL = `LEFT JOIN LATERAL (
    SELECT m.id AS mb_id, m.status AS mb_status, m.failure_code AS mb_failure_code, m.phone_masked AS mb_phone, m.amount AS mb_amount,
           m.vat_amount AS mb_vat, m.total_amount AS mb_total, m.vat_rate_bps AS mb_rate, m.expires_at AS mb_expires
      FROM mbway_charges m WHERE m.session_id = s.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1
  ) mb ON true`;

export interface MbwayCols {
  mb_id: string | null;
  mb_status: MbwayStatus | null;
  mb_failure_code: MbwayFailureCode | null;
  mb_phone: string | null;
  mb_amount: number | string | null;
  mb_vat: number | string | null;
  mb_total: number | string | null;
  mb_rate: number | null;
  mb_expires: string | null;
}

/** The merchant-facing `mbway` object of the latest attempt, or null when none was started. The phone is masked; nothing else about the customer is stored. */
export const mbwayDtoOf = (r: Partial<MbwayCols>): MbwayDto | null =>
  r.mb_id && r.mb_status
    ? {
        status: r.mb_status,
        phone: r.mb_phone ?? '',
        amount: Number(r.mb_amount),
        vat: { rate: (r.mb_rate ?? 0) / 10_000, amount: Number(r.mb_vat) },
        totalAmount: Number(r.mb_total),
        expiresAt: r.mb_expires!,
        failureCode: r.mb_failure_code ?? null,
      }
    : null;

/** `'card,mbway'` → `['card','mbway']`, `'pix'` → `['pix']` (the column is a constrained list). */
export const methodsOf = (list: string | null | undefined): OfferedMethod[] =>
  (list ?? 'card').split(',').filter((m): m is OfferedMethod => m === 'card' || m === 'mbway' || m === 'pix');
export const methodsColumn = (methods: readonly string[]): string => [...new Set(methods)].sort().join(',');
