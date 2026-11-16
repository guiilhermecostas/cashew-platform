import type {
  AdminChargebackDto,
  ChargebackDto,
  ChargebackEventDto,
  ChargebackReason,
  ChargebackResponseKind,
  ChargebackSource,
  ChargebackStatus,
  Currency,
  Mode,
} from '@cashew/shared';

export interface ChargebackRow {
  id: string;
  account_id: string;
  payment_id: string;
  mode: Mode;
  currency: Currency;
  amount: number;
  reason: ChargebackReason;
  source: ChargebackSource;
  provider: string | null;
  provider_ref: string | null;
  status: ChargebackStatus;
  opened_at: string;
  respond_by: string;
  response_kind: ChargebackResponseKind | null;
  response_text: string | null;
  responded_at: string | null;
  responded_by: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  registered_by: string | null;
}
export const CB_COLUMNS = `c.id, c.account_id, c.payment_id, c.mode, c.currency, c.amount, c.reason, c.source, c.provider, c.provider_ref, c.status, c.opened_at,
  c.respond_by, c.response_kind, c.response_text, c.responded_at, c.responded_by, c.resolved_at, c.resolved_by, c.registered_by`;

/** A chargeback joined with its payment and the person who answered it. */
export interface ChargebackJoined extends ChargebackRow {
  p_amount: number;
  p_currency: Currency;
  p_method: string;
  p_card_brand: string | null;
  p_customer_email: string | null;
  p_description: string | null;
  p_created_at: string;
  responder_first: string | null;
  responder_last: string | null;
}
export const JOINED_SELECT = `SELECT ${CB_COLUMNS},
       p.amount AS p_amount, p.currency AS p_currency, p.method AS p_method, p.card_brand AS p_card_brand, p.customer_email AS p_customer_email,
       p.description AS p_description, p.created_at AS p_created_at,
       ru.first_name AS responder_first, ru.last_name AS responder_last
  FROM chargebacks c
  JOIN payments p ON p.id = c.payment_id
  LEFT JOIN users ru ON ru.id = c.responded_by`;

export const isOverdue = (r: Pick<ChargebackRow, 'status' | 'respond_by'>, now = Date.now()): boolean =>
  r.status === 'needs_response' && !(Date.parse(r.respond_by) > now); // an unreadable deadline counts as passed (fail closed)

export const toChargebackDto = (r: ChargebackJoined, now = Date.now()): ChargebackDto => ({
  id: r.id,
  mode: r.mode,
  status: r.status,
  overdue: isOverdue(r, now),
  reason: r.reason,
  amount: Number(r.amount),
  currency: r.currency,
  source: r.source,
  openedAt: r.opened_at,
  respondBy: r.respond_by,
  resolvedAt: r.resolved_at,
  payment: {
    id: r.payment_id,
    amount: Number(r.p_amount),
    currency: r.p_currency,
    method: r.p_method,
    cardBrand: r.p_card_brand,
    customerEmail: r.p_customer_email,
    description: r.p_description,
    createdAt: r.p_created_at,
  },
  response:
    r.response_kind && r.responded_at
      ? {
          kind: r.response_kind,
          text: r.response_text ?? '',
          respondedAt: r.responded_at,
          respondedBy: `${r.responder_first ?? ''} ${r.responder_last ?? ''}`.trim() || 'A team member',
        }
      : null,
});

export interface EventRow {
  id: string;
  at: string;
  type: ChargebackEventDto['type'];
  visibility: 'merchant' | 'staff';
  actor_kind: 'system' | 'merchant' | 'staff';
  actor_id: string | null;
  data: string;
  note: string | null;
  staff_name?: string | null;
}
export const parseData = (raw: string): ChargebackEventDto['data'] => {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as ChargebackEventDto['data']) : {};
  } catch {
    return {};
  }
};
export const toEventDto = (e: EventRow): ChargebackEventDto => ({
  id: e.id,
  at: e.at,
  type: e.type,
  actor: e.actor_kind,
  data: parseData(e.data),
});

export type AdminRow = ChargebackJoined & {
  merchant_first: string | null;
  merchant_last: string | null;
  merchant_email: string | null;
  registered_name: string | null;
};
export const toAdminDto = (r: AdminRow, now = Date.now()): AdminChargebackDto => ({
  ...toChargebackDto(r, now),
  accountId: r.account_id,
  merchantName: `${r.merchant_first ?? ''} ${r.merchant_last ?? ''}`.trim(),
  merchantEmail: r.merchant_email,
  registeredBy: r.registered_name,
});
