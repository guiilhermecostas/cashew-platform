import {
  CHARGEBACK_LIMITS,
  type ChargebackDetailDto,
  type ChargebackEventDto,
  type ChargebackEventType,
  type ChargebackReason,
  type ChargebackSource,
  type ChargebackSummaryDto,
  type Currency,
  type ListChargebacksQuery,
  type Mode,
  type RespondChargebackRequest,
} from '@cashew/shared';
import { RespondChargebackRequestSchema } from '@cashew/shared';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { chargebackOpenedMail, chargebackResolvedMail } from '../../lib/chargeback-mails.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { AuthContext } from '../../lib/session.js';
import { systemNotify } from '../notifications/system.js';
import { addLedgerEntry, DAY_MS } from '../payments/ledger.js';
import { coverChargebackLoss } from '../reserves/service.js';
import { accountRecipients } from '../team/access.js';
import { keyset, likeContains, pageBy } from '../admin/query.js';
import { CB_COLUMNS, JOINED_SELECT, toChargebackDto, toEventDto, type ChargebackJoined, type ChargebackRow, type EventRow } from './dto.js';

/**
 * Chargebacks (ADR-0029). The rules, in one place:
 *  - a chargeback belongs to ONE succeeded (or refunded) payment of the account and cannot exceed its amount; one per payment (the database says so too);
 *  - OPENING it debits the ledger with exactly the disputed amount, inside the same transaction (the money is taken back at once, as the provider does);
 *    WINNING it credits exactly that amount back; losing it keeps the debit. Both entries are checked by the database (migration 0017);
 *  - the merchant must ANSWER every chargeback (contest with an explanation, or accept) before its deadline; a late answer is still taken and is marked
 *    late; nothing is ever decided for the merchant by silence: staff see what is unanswered and overdue;
 *  - the provider's decision is recorded by staff (a fresh authenticator code) and is what returns or keeps the money;
 *  - the history is an append-only list of events; internal notes are `staff` events the merchant API never returns.
 */
export const CHARGEBACK_ID = /^cbk_[A-Za-z0-9_-]{16,40}$/;
export interface Actor {
  ip: string | null;
  userAgent: string | null;
}
const nowIso = () => new Date().toISOString();
export const respondDeadline = (from: Date): Date => new Date(from.getTime() + CHARGEBACK_LIMITS.respondWithinDays * DAY_MS);

export async function addEvent(
  ctx: Ctx,
  chargebackId: string,
  e: {
    type: ChargebackEventType;
    visibility: 'merchant' | 'staff';
    actorKind: 'system' | 'merchant' | 'staff';
    actorId?: string | null;
    data?: Record<string, string | number | null>;
    note?: string | null;
    at?: Date;
  },
): Promise<void> {
  await ctx.db.run(
    'INSERT INTO chargeback_events (id, chargeback_id, at, type, visibility, actor_kind, actor_id, data, note) VALUES (?,?,?,?,?,?,?,?,?)',
    newId('cbe'),
    chargebackId,
    (e.at ?? new Date()).toISOString(),
    e.type,
    e.visibility,
    e.actorKind,
    e.actorId ?? null,
    JSON.stringify(e.data ?? {}),
    e.note ?? null,
  );
}

/** A chargeback is blocking a refund of its payment while it is open or lost (a refund on top would pay the customer twice). */
export async function blocksRefund(ctx: Ctx, paymentId: string): Promise<boolean> {
  const r = await ctx.db.one<{ status: string }>('SELECT status FROM chargebacks WHERE payment_id = ?', paymentId);
  return !!r && r.status !== 'won';
}

// ── opening ─────────────────────────────────────────────────────────────────────────────────────────────────────
export interface OpenInput {
  accountId: string;
  paymentId: string;
  mode: Mode;
  reason: ChargebackReason;
  /** Default: the whole payment. */
  amount?: number | undefined;
  source: ChargebackSource;
  provider?: string | null;
  providerRef?: string | null;
  registeredBy?: string | null;
  actor: AuditActor;
  note?: string | null;
  now?: Date;
}

/**
 * Opens a chargeback and debits the ledger, in ONE transaction. A provider dispute that was already recorded (same provider and reference), or any
 * second dispute reported by a provider for a payment that has one, is not an error: the first stays and `created` is false. Staff and the simulation get
 * a clear conflict instead.
 */
export async function openChargeback(ctx: Ctx, i: OpenInput): Promise<{ row: ChargebackRow; created: boolean }> {
  const now = i.now ?? new Date();
  const result = await ctx.db.tx(async () => {
    const p = await ctx.db.one<{ id: string; account_id: string; mode: Mode; currency: Currency; amount: number; status: string }>(
      'SELECT id, account_id, mode, currency, amount, status FROM payments WHERE id = ? AND account_id = ? AND mode = ? FOR UPDATE',
      i.paymentId,
      i.accountId,
      i.mode,
    );
    if (!p) throw Errors.notFound('Payment not found.');
    if (i.providerRef) {
      const dup = await ctx.db.one<ChargebackRow>(
        `SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.provider = ? AND c.provider_ref = ?`,
        i.provider ?? null,
        i.providerRef,
      );
      if (dup) return { row: dup, created: false };
    }
    const existing = await ctx.db.one<ChargebackRow>(`SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.payment_id = ?`, p.id);
    if (existing) {
      if (i.source === 'provider') return { row: existing, created: false };
      throw Errors.conflict('This payment already has a chargeback.');
    }
    if (p.status !== 'succeeded' && p.status !== 'refunded') throw Errors.conflict('Only a succeeded payment can be disputed.');
    const amount = i.amount ?? Number(p.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > Number(p.amount))
      throw Errors.validation('The disputed amount cannot be more than the payment.', {
        amount: 'Must be between 1 and the payment amount',
      });

    const id = newId('cbk');
    const opened = now.toISOString();
    await ctx.db.run(
      `INSERT INTO chargebacks (id, account_id, payment_id, mode, currency, amount, reason, source, provider, provider_ref, status, opened_at, respond_by, registered_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,'needs_response',?,?,?)`,
      id,
      p.account_id,
      p.id,
      p.mode,
      p.currency,
      amount,
      i.reason,
      i.source,
      i.provider ?? null,
      i.providerRef ?? null,
      opened,
      respondDeadline(now).toISOString(),
      i.registeredBy ?? null,
    );
    await addLedgerEntry(ctx.db, {
      accountId: p.account_id,
      mode: p.mode,
      currency: p.currency,
      amount: -amount,
      type: 'chargeback',
      refId: id,
      availableOn: now, // the money leaves at once: it is already taken back
      createdAt: now,
    });
    await addEvent(ctx, id, {
      type: 'opened',
      visibility: 'merchant',
      actorKind: i.source === 'staff' ? 'staff' : 'system',
      actorId: i.registeredBy ?? null,
      data: { reason: i.reason, source: i.source, amount },
      at: now,
    });
    await addEvent(ctx, id, {
      type: 'funds_debited',
      visibility: 'merchant',
      actorKind: 'system',
      data: { amount, currency: p.currency },
      at: now,
    });
    if (i.note)
      await addEvent(ctx, id, {
        type: 'note',
        visibility: 'staff',
        actorKind: 'staff',
        actorId: i.registeredBy ?? null,
        note: i.note,
        at: now,
      });
    await ctx.audit.record(
      'chargeback.opened',
      { ...i.actor, accountId: p.account_id },
      { chargebackId: id, paymentId: p.id, mode: p.mode, currency: p.currency, amount, reason: i.reason, source: i.source },
    );
    await systemNotify(ctx, p.account_id, 'chargeback.opened'); // commits with the debit: the notice exists if and only if the chargeback does
    const row = (await ctx.db.one<ChargebackRow>(`SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.id = ?`, id))!;
    return { row, created: true };
  });
  if (result.created) void mailOpened(ctx, result.row);
  return result;
}

/** To the owner and the people who may answer. Fire and forget: a mail problem never undoes a chargeback. */
async function mailOpened(ctx: Ctx, r: ChargebackRow): Promise<void> {
  try {
    const origin = ctx.env.origins[0]!;
    for (const u of await accountRecipients(ctx.db, r.account_id, 'chargebacks:respond'))
      void ctx.mailer
        .send(
          chargebackOpenedMail(u.email, u.first_name, origin, {
            amount: Number(r.amount),
            currency: r.currency,
            respondBy: r.respond_by,
            mode: r.mode,
          }),
        )
        .catch(() => undefined);
  } catch {
    /* never blocks */
  }
}
async function mailResolved(ctx: Ctx, r: ChargebackRow, outcome: 'won' | 'lost'): Promise<void> {
  try {
    const origin = ctx.env.origins[0]!;
    for (const u of await accountRecipients(ctx.db, r.account_id, 'chargebacks:read'))
      void ctx.mailer
        .send(
          chargebackResolvedMail(u.email, u.first_name, origin, { amount: Number(r.amount), currency: r.currency, outcome, mode: r.mode }),
        )
        .catch(() => undefined);
  } catch {
    /* never blocks */
  }
}

// ── resolving ───────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Records the outcome. Call INSIDE a transaction with the chargeback row locked (FOR UPDATE). `won` credits the debit back; `lost` keeps it.
 * `by` is the staff member, or null when the SIMULATION decides (test mode only).
 */
async function applyOutcome(
  ctx: Ctx,
  row: ChargebackRow,
  outcome: 'won' | 'lost',
  by: { staffId: string | null; actor: AuditActor; via: 'staff' | 'provider' | 'simulation' },
  note: string | null,
  now = new Date(),
): Promise<void> {
  const at = now.toISOString();
  await ctx.db.run('UPDATE chargebacks SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?', outcome, at, by.staffId, row.id);
  await addEvent(ctx, row.id, {
    type: 'status_changed',
    visibility: 'merchant',
    actorKind: by.staffId ? 'staff' : 'system',
    actorId: by.staffId,
    data: { from: row.status, to: outcome },
    at: now,
  });
  if (outcome === 'won') {
    await addLedgerEntry(ctx.db, {
      accountId: row.account_id,
      mode: row.mode,
      currency: row.currency,
      amount: Number(row.amount),
      type: 'chargeback_reversal',
      refId: row.id,
      availableOn: now,
      createdAt: now,
    });
    await addEvent(ctx, row.id, {
      type: 'funds_returned',
      visibility: 'merchant',
      actorKind: 'system',
      data: { amount: Number(row.amount), currency: row.currency },
      at: now,
    });
  }
  // A chargeback that is LOST is paid from the merchant's reserve first (ADR-0030); a won one touches nothing.
  if (outcome === 'lost')
    await coverChargebackLoss(
      ctx,
      { id: row.id, account_id: row.account_id, mode: row.mode, currency: row.currency, amount: Number(row.amount) },
      now,
    );
  if (note) await addEvent(ctx, row.id, { type: 'note', visibility: 'staff', actorKind: 'staff', actorId: by.staffId, note, at: now });
  await ctx.audit.record(
    by.staffId ? `admin.chargeback.${outcome}` : `chargeback.${outcome}`,
    { ...by.actor, accountId: row.account_id },
    {
      chargebackId: row.id,
      paymentId: row.payment_id,
      mode: row.mode,
      amount: Number(row.amount),
      currency: row.currency,
      from: row.status,
      via: by.via,
    },
  );
  await systemNotify(ctx, row.account_id, outcome === 'won' ? 'chargeback.won' : 'chargeback.lost');
}

/** The provider's decision, recorded by staff (`staff.id`) or arriving through the provider's webhook (`null`). Allowed from `needs_response` and `under_review`; final. The authenticator code is checked by the caller. */
export async function decideChargeback(
  ctx: Ctx,
  staff: { id: string | null },
  actor: Actor,
  rawId: string,
  d: { outcome: 'won' | 'lost'; note?: string | undefined },
): Promise<ChargebackRow> {
  if (!CHARGEBACK_ID.test(rawId)) throw Errors.notFound('Chargeback not found.');
  const row = await ctx.db.tx(async () => {
    const r = await ctx.db.one<ChargebackRow>(`SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.id = ? FOR UPDATE`, rawId);
    if (!r) throw Errors.notFound('Chargeback not found.');
    if (r.status === 'won' || r.status === 'lost') throw Errors.conflict('This chargeback was already decided.');
    await applyOutcome(ctx, r, d.outcome, { staffId: staff.id, actor, via: staff.id ? 'staff' : 'provider' }, d.note?.trim() || null);
    return r;
  });
  void mailResolved(ctx, row, d.outcome);
  return row;
}

/** Staff: an internal note (visible to staff only). */
export async function addStaffNote(ctx: Ctx, staff: { id: string }, actor: Actor, rawId: string, text: string): Promise<void> {
  if (!CHARGEBACK_ID.test(rawId)) throw Errors.notFound('Chargeback not found.');
  await ctx.db.tx(async () => {
    const r = await ctx.db.one<ChargebackRow>(`SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.id = ? FOR UPDATE`, rawId);
    if (!r) throw Errors.notFound('Chargeback not found.');
    await addEvent(ctx, r.id, { type: 'note', visibility: 'staff', actorKind: 'staff', actorId: staff.id, note: text.trim() });
    await ctx.audit.record('admin.chargeback.note', { ...actor, accountId: r.account_id }, { chargebackId: r.id });
  });
}

// ── the merchant answers ────────────────────────────────────────────────────────────────────────────────────────
/**
 * The merchant's answer: contest (with an explanation staff will read and use) or accept. Allowed until it is decided, and it can be improved: the
 * last answer stands and every version is in the history. A late answer is taken and marked late. In TEST mode a simulated chargeback is decided on the
 * spot (contested → won, accepted → lost) so the whole life of a chargeback can be tried.
 */
export async function respondToChargeback(
  ctx: Ctx,
  a: AuthContext,
  actor: Actor,
  rawId: string,
  input: RespondChargebackRequest,
): Promise<ChargebackDetailDto> {
  if (!CHARGEBACK_ID.test(rawId)) throw Errors.notFound('Chargeback not found.');
  const body = RespondChargebackRequestSchema.parse(input);
  const text = body.text.trim();
  let simulated = false;
  await ctx.db.tx(async () => {
    const r = await ctx.db.one<ChargebackRow>(
      `SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.id = ? AND c.account_id = ? FOR UPDATE`,
      rawId,
      a.account.id,
    );
    if (!r) throw Errors.notFound('Chargeback not found.');
    if (r.status === 'won' || r.status === 'lost') throw Errors.conflict('This chargeback is closed: it can no longer be answered.');
    const now = new Date();
    const late = Date.parse(r.respond_by) <= now.getTime();
    const first = !r.response_kind;
    await ctx.db.run(
      "UPDATE chargebacks SET response_kind = ?, response_text = ?, responded_at = ?, responded_by = ?, status = 'under_review' WHERE id = ?",
      body.kind,
      text === '' ? null : text,
      now.toISOString(),
      a.user.id,
      r.id,
    );
    await addEvent(ctx, r.id, {
      type: first ? 'responded' : 'response_updated',
      visibility: 'merchant',
      actorKind: 'merchant',
      actorId: a.user.id,
      data: { kind: body.kind, late: late ? 1 : 0 },
      at: now,
    });
    await ctx.audit.record(
      first ? 'chargeback.responded' : 'chargeback.response_updated',
      { ...actor, accountId: a.account.id, userId: a.user.id },
      { chargebackId: r.id, kind: body.kind, late, characters: text.length },
    );
    if (r.source === 'simulation' && r.mode === 'test') {
      simulated = true;
      const fresh = { ...r, status: 'under_review' as const };
      await applyOutcome(
        ctx,
        fresh,
        body.kind === 'contest' ? 'won' : 'lost',
        { staffId: null, actor, via: 'simulation' },
        null,
        new Date(now.getTime() + 1),
      );
    }
  });
  if (simulated) {
    const closed = (await ctx.db.one<ChargebackRow>(`SELECT ${CB_COLUMNS} FROM chargebacks c WHERE c.id = ?`, rawId))!;
    if (closed.status === 'won' || closed.status === 'lost') void mailResolved(ctx, closed, closed.status);
  }
  return getChargeback(ctx, a.account.id, rawId);
}

/** Test mode only: a chargeback on a test payment, to try the whole flow. */
export async function simulateChargeback(
  ctx: Ctx,
  a: AuthContext,
  actor: Actor,
  paymentId: string,
  body: { reason: ChargebackReason; amount?: number | undefined },
): Promise<ChargebackDetailDto> {
  const { row } = await openChargeback(ctx, {
    accountId: a.account.id,
    paymentId,
    mode: 'test',
    reason: body.reason,
    amount: body.amount,
    source: 'simulation',
    actor: { ...actor, userId: a.user.id },
  });
  return getChargeback(ctx, a.account.id, row.id);
}

// ── reading (merchant) ──────────────────────────────────────────────────────────────────────────────────────────
/** One search text: its words are AND-ed, each against the ids and the customer's e-mail (a `%` or `_` typed by the person is matched literally). */
export function searchClause(q: string, params: (string | number)[]): string {
  let where = '';
  for (const term of q.split(/\s+/).filter(Boolean)) {
    where += ` AND (c.id = ? OR c.payment_id = ? OR lower(p.customer_email) LIKE ? ESCAPE '\\')`;
    params.push(term, term, likeContains(term));
  }
  return where;
}
export function instantOf(raw: string, field: string): string {
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) throw Errors.validation('Check the filters.', { [field]: 'Not a valid date' });
  return new Date(t).toISOString();
}

export async function listChargebacks(ctx: Ctx, accountId: string, q: ListChargebacksQuery) {
  const params: (string | number)[] = [accountId, q.mode];
  let where = 'c.account_id = ? AND c.mode = ?';
  const add = (clause: string, ...v: (string | number)[]) => {
    where += ` AND ${clause}`;
    params.push(...v);
  };
  if (q.needsResponse) add("c.status = 'needs_response'");
  else if (q.status) add('c.status = ?', q.status);
  if (q.reason) add('c.reason = ?', q.reason);
  if (q.currency) add('c.currency = ?', q.currency);
  if (q.openedFrom) add('c.opened_at >= ?', instantOf(q.openedFrom, 'openedFrom'));
  if (q.openedTo) add('c.opened_at < ?', instantOf(q.openedTo, 'openedTo'));
  if (q.minAmount !== undefined) add('c.amount >= ?', q.minAmount);
  if (q.maxAmount !== undefined) add('c.amount <= ?', q.maxAmount);
  if (q.q) where += searchClause(q.q, params);
  const k = keyset(q.cursor, 'c.opened_at', 'c.id', 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<ChargebackJoined>(
    `${JOINED_SELECT} WHERE ${where} ORDER BY c.opened_at DESC, c.id DESC LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.opened_at, id: r.id }));
  const now = Date.now();
  return { data: page.map((r) => toChargebackDto(r, now)), nextCursor };
}

export async function chargebackSummary(ctx: Ctx, accountId: string, mode: Mode): Promise<ChargebackSummaryDto> {
  const now = nowIso();
  const r = (await ctx.db.one<Record<string, number | string | null>>(
    `SELECT COUNT(*) FILTER (WHERE status = 'needs_response') AS needs,
            COUNT(*) FILTER (WHERE status = 'needs_response' AND respond_by <= ?) AS overdue,
            MIN(respond_by) FILTER (WHERE status = 'needs_response') AS next_by,
            COUNT(*) FILTER (WHERE status = 'under_review') AS review,
            COUNT(*) FILTER (WHERE status = 'won') AS won,
            COUNT(*) FILTER (WHERE status = 'lost') AS lost,
            COUNT(*) AS total
       FROM chargebacks WHERE account_id = ? AND mode = ?`,
    now,
    accountId,
    mode,
  ))!;
  return {
    needsResponse: Number(r.needs),
    overdue: Number(r.overdue),
    nextRespondBy: (r.next_by as string | null) ?? null,
    underReview: Number(r.review),
    won: Number(r.won),
    lost: Number(r.lost),
    total: Number(r.total),
  };
}

/** One chargeback of the account with the history the merchant may read (never a staff note). */
export async function getChargeback(ctx: Ctx, accountId: string, rawId: string): Promise<ChargebackDetailDto> {
  if (!CHARGEBACK_ID.test(rawId)) throw Errors.notFound('Chargeback not found.');
  const r = await ctx.db.one<ChargebackJoined>(`${JOINED_SELECT} WHERE c.id = ? AND c.account_id = ?`, rawId, accountId);
  if (!r) throw Errors.notFound('Chargeback not found.');
  const events = await ctx.db.all<EventRow>(
    "SELECT id, at, type, visibility, actor_kind, actor_id, data, note FROM chargeback_events WHERE chargeback_id = ? AND visibility = 'merchant' ORDER BY seq",
    r.id,
  );
  return { chargeback: toChargebackDto(r), events: events.map(toEventDto) as ChargebackEventDto[] };
}

export { AppError };
