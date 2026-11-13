import type { PaymentDto } from '@cashew/shared';
import { minorToMajor } from './money';

/**
 * Makes one CSV cell safe to open in a spreadsheet: cells that would be interpreted as a formula
 * (start with = + - @, or a tab / carriage return) get a leading single quote, then RFC 4180 quoting is applied.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_HEADERS = [
  'id',
  'created_at',
  'status',
  'amount',
  'currency',
  'fee',
  'net',
  'method',
  'card_brand',
  'customer_email',
  'description',
  'failure_code',
] as const;

export function paymentsToCsv(payments: PaymentDto[]): string {
  const rows = payments.map((p) => [
    p.id,
    p.createdAt,
    p.status,
    minorToMajor(p.amount),
    p.currency,
    minorToMajor(p.fee),
    minorToMajor(p.net),
    p.method,
    p.cardBrand,
    p.customerEmail,
    p.description,
    p.failureCode,
  ]);
  return [CSV_HEADERS as readonly string[], ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n';
}

/** Client-side download (no server round trip). BOM so Excel reads UTF-8. */
export function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
