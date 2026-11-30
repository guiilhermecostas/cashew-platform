import type { PixCheckoutDto, PixDto, PixFailureCode, PixStatus } from '@cashew/shared';

/**
 * The columns of a checkout session's LATEST Pix charge, joined onto every session query (see SELECT_SESSION in service.ts). A leaf module: it imports
 * nothing from the checkout code, so the outbound webhooks and the service can both use it without an import cycle.
 */
export const PIX_LATERAL = `LEFT JOIN LATERAL (
    SELECT x.id AS px_id, x.status AS px_status, x.failure_code AS px_failure_code, x.amount AS px_amount, x.expires_at AS px_expires,
           x.paid_at AS px_paid_at, x.refunded_at AS px_refunded_at, x.copy_paste AS px_copy_paste, x.qr_image AS px_qr
      FROM pix_charges x WHERE x.session_id = s.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1
  ) px ON true`;

export interface PixCols {
  px_id: string | null;
  px_status: PixStatus | null;
  px_failure_code: PixFailureCode | null;
  px_amount: number | string | null;
  px_expires: string | null;
  px_paid_at: string | null;
  px_refunded_at: string | null;
  px_copy_paste: string | null;
  px_qr: string | null;
}

/**
 * The merchant-facing `pix` object of the latest charge, or null when none was started. The code is only handed out while the charge can still be paid;
 * the payer's name, CPF/CNPJ and e-mail are not stored, so there is nothing else to show.
 */
export const pixDtoOf = (r: Partial<PixCols>): PixDto | null =>
  r.px_id && r.px_status
    ? {
        status: r.px_status,
        amount: Number(r.px_amount),
        expiresAt: r.px_expires!,
        paidAt: r.px_paid_at ?? null,
        refundedAt: r.px_refunded_at ?? null,
        failureCode: r.px_failure_code ?? null,
        copyPaste: r.px_status === 'pending' ? (r.px_copy_paste ?? null) : null,
      }
    : null;

/** The same for the hosted page, which also draws the QR code (only while pending). */
export const pixCheckoutDtoOf = (r: Partial<PixCols>): PixCheckoutDto | null => {
  const d = pixDtoOf(r);
  return d ? { ...d, qrImage: d.status === 'pending' ? (r.px_qr ?? null) : null } : null;
};
