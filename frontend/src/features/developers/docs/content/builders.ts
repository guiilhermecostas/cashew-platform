import { CreatePaymentSessionRequestSchema, MAX_CHARGE, MIN_CHARGE, PAYMENT_ID_RE, parseMajorToMinor } from '@cashew/shared';
import type { Req } from './model';

/** The request builder (playground): field definitions + a pure `build` that validates and returns the request to render. */
export interface MetaPair {
  k: string;
  v: string;
}
export type Values = Record<string, string | MetaPair[]>;
export type FieldDef =
  | { kind: 'text'; key: string; label: string; hint?: string; placeholder?: string; mono?: boolean; maxLength?: number }
  | { kind: 'select'; key: string; label: string; hint?: string; options: Array<[string, string]> }
  | { kind: 'metadata'; key: string; label: string; hint?: string };
export type BuildResult = { ok: true; req: Req } | { ok: false; errors: Record<string, string> };
export interface BuilderDef {
  id: string;
  title: string;
  /** What the form is for, one sentence. */
  intro: string;
  fields: FieldDef[];
  defaults: Values;
  build: (v: Values) => BuildResult;
}

/**
 * Every message a request builder can show next to a field. They are the English the form validates with; the screen translates them where it shows them
 * (`tServer`), and `content/i18n.ts` lists them for the Portuguese catalogue.
 */
export const BUILDER_MESSAGES = {
  amountMissing: 'Enter an amount.',
  amountFormat: 'Use numbers only, with at most 2 decimals (e.g. 25.00).',
  amountMin: 'The minimum is 0.50.',
  amountMax: 'The maximum is 999,999.99.',
  idempotencyKey: 'Use 1 to 64 characters: letters, numbers, "_" or "-".',
  metadata: 'Metadata keys must be unique and not empty.',
  limit: 'Use a whole number from 1 to 100.',
  refundAmount: 'Use numbers only, with at most 2 decimals (e.g. 10.00).',
  paymentId: 'Ids look like cashew_id_ followed by 15 letters and numbers (older ones: pay_ followed by 22 characters).',
  pixEmail: 'Enter the payer’s e-mail: Pix needs one.',
} as const;

export const EXAMPLE_ID = 'cashew_id_8Zq2xT1mK9aB4cD';
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;

const str = (v: Values, k: string) => (typeof v[k] === 'string' ? (v[k] as string).trim() : '');
const pairs = (v: Values, k: string) => (Array.isArray(v[k]) ? (v[k] as MetaPair[]) : []);

/** Converts "12.34" to 1234 with the shared helper and checks the range the API enforces. */
export function amountToMinor(input: string): { ok: true; minor: number } | { ok: false; message: string } {
  if (!input.trim()) return { ok: false, message: BUILDER_MESSAGES.amountMissing };
  const minor = parseMajorToMinor(input);
  if (minor === null) return { ok: false, message: BUILDER_MESSAGES.amountFormat };
  if (minor < MIN_CHARGE) return { ok: false, message: BUILDER_MESSAGES.amountMin };
  if (minor > MAX_CHARGE) return { ok: false, message: BUILDER_MESSAGES.amountMax };
  return { ok: true, minor };
}

const createBuilder: BuilderDef = {
  id: 'create',
  title: 'Create a payment session',
  intro: 'Fill in the form and the snippets below update as you type. Nothing is sent anywhere: this page only writes code for you.',
  fields: [
    {
      kind: 'text',
      key: 'amount',
      label: 'Amount (major units)',
      hint: 'e.g. 25.00. Converted to minor units (cents) for the API.',
      mono: true,
    },
    {
      kind: 'select',
      key: 'currency',
      label: 'Currency',
      options: [
        ['usd', 'USD'],
        ['eur', 'EUR'],
      ],
    },
    {
      kind: 'text',
      key: 'description',
      label: 'Description',
      hint: 'Up to 200 characters. Name the product you really sell, as the Terms of Service require.',
      maxLength: 200,
    },
    { kind: 'text', key: 'customerEmail', label: 'Customer email', hint: 'Optional.', maxLength: 254 },
    { kind: 'metadata', key: 'metadata', label: 'Metadata', hint: 'Optional, up to 10 pairs. Never put secrets here.' },
    {
      kind: 'text',
      key: 'idempotencyKey',
      label: 'Idempotency-Key',
      hint: 'Optional. 1-64 characters: letters, numbers, _ or -.',
      mono: true,
      maxLength: 64,
    },
    {
      kind: 'text',
      key: 'returnUrl',
      label: 'Return URL',
      hint: 'Optional. https:// (http://localhost works in development).',
      mono: true,
      maxLength: 2048,
    },
  ],
  defaults: {
    amount: '25.00',
    currency: 'usd',
    description: 'Order #1042',
    customerEmail: '',
    metadata: [{ k: 'order_id', v: '1042' }],
    idempotencyKey: 'order-1042',
    returnUrl: '',
  },
  build(v) {
    const errors: Record<string, string> = {};
    const a = amountToMinor(str(v, 'amount'));
    if (!a.ok) errors.amount = a.message;
    const idem = str(v, 'idempotencyKey');
    if (idem && !IDEMPOTENCY_KEY_RE.test(idem)) errors.idempotencyKey = BUILDER_MESSAGES.idempotencyKey;
    const metadata: Record<string, string> = {};
    const rows = pairs(v, 'metadata').filter((p) => p.k.trim() || p.v.trim());
    for (const p of rows) metadata[p.k.trim()] = p.v;
    if (rows.length && Object.keys(metadata).length !== rows.length && !errors.metadata) errors.metadata = BUILDER_MESSAGES.metadata;
    const body = {
      amount: a.ok ? a.minor : 0,
      currency: (str(v, 'currency') || 'usd').toLowerCase(),
      ...(str(v, 'description') ? { description: str(v, 'description') } : {}),
      ...(str(v, 'customerEmail') ? { customerEmail: str(v, 'customerEmail') } : {}),
      ...(Object.keys(metadata).length ? { metadata } : {}),
      ...(str(v, 'returnUrl') ? { returnUrl: str(v, 'returnUrl') } : {}),
    };
    // The request schema of the API itself is the validator: what passes here is accepted by the server.
    const parsed = CreatePaymentSessionRequestSchema.safeParse(body);
    if (!parsed.success)
      for (const i of parsed.error.issues) {
        const key = String(i.path[0] ?? '_');
        if (key !== 'amount' && !errors[key]) errors[key] = i.message;
      }
    if (Object.keys(errors).length) return { ok: false, errors };
    return {
      ok: true,
      req: { method: 'POST', path: '/v1/payment-sessions', ...(idem ? { headers: { 'Idempotency-Key': idem } } : {}), body },
    };
  },
};

const idField: FieldDef = {
  kind: 'text',
  key: 'id',
  label: 'Payment session id',
  hint: 'The id returned when you created the session (cashew_id_ + 15 characters).',
  mono: true,
};
const idError = (id: string) => (PAYMENT_ID_RE.test(id) ? undefined : BUILDER_MESSAGES.paymentId);

const retrieveBuilder: BuilderDef = {
  id: 'retrieve',
  title: 'Retrieve a payment session',
  intro: 'Paste a session id to get a ready-to-run request.',
  fields: [idField],
  defaults: { id: EXAMPLE_ID },
  build(v) {
    const id = str(v, 'id');
    const e = idError(id);
    return e ? { ok: false, errors: { id: e } } : { ok: true, req: { method: 'GET', path: `/v1/payment-sessions/${id}` } };
  },
};

const listBuilder: BuilderDef = {
  id: 'list',
  title: 'List payment sessions',
  intro: 'Choose filters and page size.',
  fields: [
    { kind: 'text', key: 'limit', label: 'Limit', hint: '1 to 100 (default 25).', mono: true },
    {
      kind: 'select',
      key: 'status',
      label: 'Status',
      options: [
        ['', 'Any'],
        ['open', 'open'],
        ['succeeded', 'succeeded'],
        ['failed', 'failed'],
        ['refunded', 'refunded'],
        ['expired', 'expired'],
      ],
    },
    {
      kind: 'select',
      key: 'currency',
      label: 'Currency',
      options: [
        ['', 'Any'],
        ['usd', 'usd'],
        ['eur', 'eur'],
        ['brl', 'brl'],
      ],
    },
    { kind: 'text', key: 'cursor', label: 'Cursor', hint: 'Optional: the nextCursor of the previous page.', mono: true, maxLength: 200 },
  ],
  defaults: { limit: '10', status: '', currency: '', cursor: '' },
  build(v) {
    const errors: Record<string, string> = {};
    const limit = str(v, 'limit');
    if (limit && !(/^\d{1,3}$/.test(limit) && +limit >= 1 && +limit <= 100)) errors.limit = BUILDER_MESSAGES.limit;
    if (Object.keys(errors).length) return { ok: false, errors };
    const query: Record<string, string | number> = {};
    if (limit) query.limit = +limit;
    if (str(v, 'status')) query.status = str(v, 'status');
    if (str(v, 'currency')) query.currency = str(v, 'currency');
    if (str(v, 'cursor')) query.cursor = str(v, 'cursor');
    return { ok: true, req: { method: 'GET', path: '/v1/payment-sessions', ...(Object.keys(query).length ? { query } : {}) } };
  },
};

const refundBuilder: BuilderDef = {
  id: 'refund',
  title: 'Refund a payment',
  intro: 'Leave the amount empty for a full refund, or enter a part of the payment for a partial refund.',
  fields: [
    idField,
    { kind: 'text', key: 'amount', label: 'Amount (major units)', hint: 'Optional. Empty = everything that is left.', mono: true },
  ],
  defaults: { id: EXAMPLE_ID, amount: '10.00' },
  build(v) {
    const errors: Record<string, string> = {};
    const id = str(v, 'id');
    const e = idError(id);
    if (e) errors.id = e;
    const amount = str(v, 'amount');
    let minor: number | null = null;
    if (amount) {
      minor = parseMajorToMinor(amount);
      if (minor === null || minor < 1) errors.amount = BUILDER_MESSAGES.refundAmount;
    }
    if (Object.keys(errors).length) return { ok: false, errors };
    return { ok: true, req: { method: 'POST', path: `/v1/payment-sessions/${id}/refunds`, body: minor === null ? {} : { amount: minor } } };
  },
};

const balanceBuilder: BuilderDef = {
  id: 'balance',
  title: 'Retrieve your balance',
  intro: 'No parameters: the balance of the key’s mode is returned.',
  fields: [],
  defaults: {},
  build: () => ({ ok: true, req: { method: 'GET', path: '/v1/balance' } }),
};

const createMbwayBuilder: BuilderDef = {
  id: 'create-mbway',
  title: 'Create an MB WAY payment',
  intro: 'Fill in the form and the snippets below update as you type. Nothing is sent anywhere: this page only writes code for you.',
  fields: [
    {
      kind: 'text',
      key: 'amount',
      label: 'Amount in EUR (major units)',
      hint: 'e.g. 100.00. The 23% VAT is added on top for the customer.',
      mono: true,
    },
    {
      kind: 'text',
      key: 'description',
      label: 'Description',
      hint: 'Up to 200 characters. Name the product you really sell, as the Terms of Service require.',
      maxLength: 200,
    },
    { kind: 'text', key: 'name', label: 'Customer name', hint: 'The full name of the person who pays.', maxLength: 80 },
    {
      kind: 'text',
      key: 'phone',
      label: 'MB WAY phone number',
      hint: 'A Portuguese mobile number, e.g. 912345678 or +351912345678.',
      mono: true,
      maxLength: 20,
    },
    {
      kind: 'text',
      key: 'taxId',
      label: 'NIF',
      hint: 'The customer’s 9-digit Portuguese tax number, e.g. 123456789.',
      mono: true,
      maxLength: 16,
    },
    {
      kind: 'text',
      key: 'idempotencyKey',
      label: 'Idempotency-Key',
      hint: 'Optional. 1-64 characters: letters, numbers, _ or -.',
      mono: true,
      maxLength: 64,
    },
  ],
  defaults: {
    amount: '100.00',
    description: 'Online course',
    name: 'Rita Almeida',
    phone: '912345678',
    taxId: '123456789',
    idempotencyKey: 'order-1042',
  },
  build(v) {
    const errors: Record<string, string> = {};
    const a = amountToMinor(str(v, 'amount'));
    if (!a.ok) errors.amount = a.message;
    const idem = str(v, 'idempotencyKey');
    if (idem && !IDEMPOTENCY_KEY_RE.test(idem)) errors.idempotencyKey = BUILDER_MESSAGES.idempotencyKey;
    const body = {
      amount: a.ok ? a.minor : 0,
      currency: 'eur',
      paymentMethod: 'mbway',
      ...(str(v, 'description') ? { description: str(v, 'description') } : {}),
      customer: { name: str(v, 'name'), phone: str(v, 'phone'), taxId: str(v, 'taxId') },
    };
    // The API's own request schema is the validator: what passes here is accepted by the server.
    const parsed = CreatePaymentSessionRequestSchema.safeParse(body);
    if (!parsed.success)
      for (const i of parsed.error.issues) {
        const key = i.path[0] === 'customer' ? String(i.path[1] ?? 'name') : String(i.path[0] ?? '_');
        if (key !== 'amount' && !errors[key]) errors[key] = i.message;
      }
    if (Object.keys(errors).length) return { ok: false, errors };
    return {
      ok: true,
      req: { method: 'POST', path: '/v1/payment-sessions', ...(idem ? { headers: { 'Idempotency-Key': idem } } : {}), body },
    };
  },
};

const createPixBuilder: BuilderDef = {
  id: 'create-pix',
  title: 'Create a Pix payment',
  intro: 'Fill in the form and the snippets below update as you type. Nothing is sent anywhere: this page only writes code for you.',
  fields: [
    {
      kind: 'text',
      key: 'amount',
      label: 'Amount in BRL (major units)',
      hint: 'e.g. 150.00. The customer pays exactly this amount.',
      mono: true,
    },
    {
      kind: 'text',
      key: 'description',
      label: 'Description',
      hint: 'Up to 200 characters. Name the product you really sell, as the Terms of Service require.',
      maxLength: 200,
    },
    { kind: 'text', key: 'name', label: 'Payer name', hint: 'The full name of the person who pays.', maxLength: 80 },
    {
      kind: 'text',
      key: 'taxId',
      label: 'CPF or CNPJ',
      hint: 'The payer’s CPF (11 digits) or CNPJ (14 characters), with or without dots and dashes, e.g. 529.982.247-25.',
      mono: true,
      maxLength: 24,
    },
    { kind: 'text', key: 'email', label: 'Payer e-mail', hint: 'Needed by Pix. It is sent with the payment and not kept.', maxLength: 254 },
    {
      kind: 'text',
      key: 'phone',
      label: 'Payer phone',
      hint: 'Optional. A Brazilian mobile number with area code, e.g. (11) 91234-5678.',
      mono: true,
      maxLength: 30,
    },
    {
      kind: 'text',
      key: 'idempotencyKey',
      label: 'Idempotency-Key',
      hint: 'Optional. 1-64 characters: letters, numbers, _ or -.',
      mono: true,
      maxLength: 64,
    },
  ],
  defaults: {
    amount: '150.00',
    description: 'Online course',
    name: 'Maria Souza',
    taxId: '52998224725',
    email: 'maria@example.com',
    phone: '',
    idempotencyKey: 'order-1050',
  },
  build(v) {
    const errors: Record<string, string> = {};
    const a = amountToMinor(str(v, 'amount'));
    if (!a.ok) errors.amount = a.message;
    const idem = str(v, 'idempotencyKey');
    if (idem && !IDEMPOTENCY_KEY_RE.test(idem)) errors.idempotencyKey = BUILDER_MESSAGES.idempotencyKey;
    if (!str(v, 'email')) errors.email = BUILDER_MESSAGES.pixEmail;
    const body = {
      amount: a.ok ? a.minor : 0,
      currency: 'brl',
      paymentMethod: 'pix',
      ...(str(v, 'description') ? { description: str(v, 'description') } : {}),
      ...(str(v, 'email') ? { customerEmail: str(v, 'email') } : {}),
      customer: { name: str(v, 'name'), taxId: str(v, 'taxId'), ...(str(v, 'phone') ? { phone: str(v, 'phone') } : {}) },
    };
    // The API's own request schema is the validator: what passes here is accepted by the server.
    const parsed = CreatePaymentSessionRequestSchema.safeParse(body);
    if (!parsed.success)
      for (const i of parsed.error.issues) {
        const key =
          i.path[0] === 'customer' ? String(i.path[1] ?? 'name') : i.path[0] === 'customerEmail' ? 'email' : String(i.path[0] ?? '_');
        if (key !== 'amount' && !errors[key]) errors[key] = i.message;
      }
    if (Object.keys(errors).length) return { ok: false, errors };
    return {
      ok: true,
      req: { method: 'POST', path: '/v1/payment-sessions', ...(idem ? { headers: { 'Idempotency-Key': idem } } : {}), body },
    };
  },
};

export const BUILDERS: Record<string, BuilderDef> = Object.fromEntries(
  [createBuilder, createMbwayBuilder, createPixBuilder, retrieveBuilder, listBuilder, refundBuilder, balanceBuilder].map((b) => [b.id, b]),
);
