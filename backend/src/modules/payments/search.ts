import {
  PAYMENT_SEARCH_MAX_TERMS,
  foldSearchText,
  splitSearchTerms,
  type CardBrand,
  type Currency,
  type Mode,
  type PaymentFilterMethod,
  type PaymentStatus,
} from '@cashew/shared';
import type { SqlParam } from '../../db/client.js';

/**
 * Payment search: turns the validated list filters into a parameterised WHERE clause.
 *
 * Rules that keep it safe and predictable:
 * - SQL text is built only from the constants in this file. Everything that comes from the client (search words, dates, ids) is a bound
 *   parameter; the words are turned into LIKE patterns with `%`, `_` and the escape character escaped, so they can never act as wildcards.
 * - `account_id` and `mode` are always the first two conditions and come from the session, never from the filters.
 * - Case and accents do not matter: the word is folded ("García" → "garcia") in the application and the column is folded in SQL (`lower` +
 *   `translate` over the accented Latin letters, see FOLD_SQL), so no extension (unaccent) is needed on the database.
 * - Words are AND-ed. One word matches when ANY of: customer e-mail contains it · description contains it · the payment id contains it
 *   (4+ characters, to keep short words from matching random id characters) · it reads as an amount equal to `amount` ·
 *   the method / network label contains it (3+ characters) · the status starts with it (3+ characters).
 */

const ESC = '\\';
const LIKE = "LIKE ? ESCAPE '\\'";

/** `%`, `_` and the escape character are literal in a search word. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `${ESC}${c}`);

/**
 * SQL counterpart of `foldSearchText` (lower-case + accent stripping): `translate` maps every accented Latin letter (Latin-1 Supplement, Latin
 * Extended-A/B, Latin Extended Additional) to its folded form, computed with the very same JS function so the two cannot drift apart. Upper-case
 * accented letters are mapped too, because `lower()` only lower-cases ASCII under a C locale. The mapping is a constant of the code, never user input.
 */
const foldTables = (): { from: string; to: string } => {
  let from = '';
  let to = '';
  for (const [lo, hi] of [
    [0x00c0, 0x024f],
    [0x1e00, 0x1eff],
  ] as const)
    for (let cp = lo; cp <= hi; cp++) {
      const c = String.fromCodePoint(cp);
      const f = foldSearchText(c);
      if (f !== c && f.length === 1) {
        from += c;
        to += f;
      }
    }
  return { from, to };
};
const FOLD = foldTables();
// Pure-ASCII text (the common case) only needs lower(): the (comparatively slow) translate runs just for rows that contain a non-ASCII character.
const foldColumn = (col: string): string =>
  `(CASE WHEN octet_length(${col}) = char_length(${col}) THEN lower(${col}) ELSE translate(lower(${col}), '${FOLD.from}', '${FOLD.to}') END)`;

/** What the dashboard shows for a method, as searchable text. Cards carry their network, so both "card" and "visa" find a Visa payment. */
const METHOD_TEXT_SQL =
  "(CASE method WHEN 'card' THEN 'card ' || COALESCE(card_brand, '') WHEN 'apple_pay' THEN 'apple pay' WHEN 'google_pay' THEN 'google pay'" +
  " WHEN 'sepa_debit' THEN 'sepa direct debit' WHEN 'ideal' THEN 'ideal' WHEN 'bank_transfer' THEN 'bank transfer' WHEN 'mbway' THEN 'mb way mbway' WHEN 'pix' THEN 'pix' ELSE method END)";

const MAX_WHOLE_DIGITS = 9; // amounts never exceed 99,999,999 minor units

/**
 * "48", "48.7", "$48.70", "€1,272.40", "R$48,70", "1272.4", "48,70" → minor units (4800, 4870, 4870, 127240, 4870, 127240, 4870). Anything else → null.
 * The currency symbol is ignored (the Currency filter exists for that). A comma followed by three digits groups thousands;
 * a comma followed by one or two digits is a decimal comma.
 */
export function parseAmountTerm(term: string): number | null {
  const t = term.replace(/^(?:R\$|[$€])/i, '');
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const whole = m[1]!.replace(/,/g, '');
  if (whole.length > MAX_WHOLE_DIGITS) return null;
  return Number(whole) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export interface PaymentFilters {
  status?: PaymentStatus | undefined;
  currency?: Currency | undefined;
  method?: PaymentFilterMethod | undefined;
  q?: string | undefined;
  /** Inclusive lower bound, ISO UTC (`…Z`). */
  createdFrom?: string | undefined;
  /** Exclusive upper bound, ISO UTC (`…Z`). */
  createdTo?: string | undefined;
}

export interface Where {
  sql: string;
  args: SqlParam[];
}

function termClause(term: string): Where {
  const folded = foldSearchText(term) || term.toLowerCase(); // a lone combining mark folds to nothing
  const contains = `%${escapeLike(folded)}%`;
  // PostgreSQL's LIKE is case-sensitive: the word is folded above and the columns are folded here (e-mails are plain ASCII in practice, so a
  // lower() is enough for them; descriptions are free text and may carry accents).
  const parts = [`lower(customer_email) ${LIKE}`, `${foldColumn('description')} ${LIKE}`];
  const args: SqlParam[] = [contains, contains];
  if (folded.length >= 4) {
    parts.push(`lower(id) ${LIKE}`);
    args.push(contains);
  }
  const minor = parseAmountTerm(term);
  if (minor !== null) {
    parts.push('amount = ?');
    args.push(minor);
  }
  if (folded.length >= 3) {
    parts.push(`${METHOD_TEXT_SQL} ${LIKE}`, `status ${LIKE}`);
    args.push(contains, `${escapeLike(folded)}%`);
  }
  return { sql: `(${parts.join(' OR ')})`, args };
}

/**
 * WHERE clause (and bound values) for one account and mode with the given filters. `cursor` is the keyset position of the last row of the
 * previous page; it only narrows the result, so a cursor made under other filters can neither leak rows nor reach another account.
 */
export function paymentsWhere(accountId: string, mode: Mode, f: PaymentFilters, cursor?: { at: string; id: string } | null): Where {
  const where = ['account_id = ?', 'mode = ?'];
  const args: SqlParam[] = [accountId, mode];
  if (f.status) {
    where.push('status = ?');
    args.push(f.status);
  }
  if (f.currency) {
    where.push('currency = ?');
    args.push(f.currency);
  }
  if (f.method) {
    if (f.method === 'visa' || f.method === 'mastercard') {
      where.push("method = 'card' AND card_brand = ?");
      args.push(f.method satisfies CardBrand);
    } else {
      where.push('method = ?');
      args.push(f.method);
    }
  }
  if (f.createdFrom) {
    where.push('created_at >= ?');
    args.push(f.createdFrom);
  }
  if (f.createdTo) {
    where.push('created_at < ?');
    args.push(f.createdTo);
  }
  if (f.q) {
    for (const term of splitSearchTerms(f.q).slice(0, PAYMENT_SEARCH_MAX_TERMS)) {
      const c = termClause(term);
      where.push(c.sql);
      args.push(...c.args);
    }
  }
  if (cursor) {
    // `created_at <= ?` is implied by the next condition but lets the planner seek into the (account, mode, created_at) index instead of skipping rows.
    where.push('created_at <= ? AND (created_at < ? OR (created_at = ? AND id < ?))');
    args.push(cursor.at, cursor.at, cursor.at, cursor.id);
  }
  return { sql: where.join(' AND '), args };
}
