import { KYC_ALLOWED_MIME, KYC_MAX_FILE_BYTES } from '@cashew/shared';

const EXT_MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

/** Client-side pre-check (the server re-validates the real file content). Returns an error message, or null when the file may be uploaded. */
export function validateDocumentFile(file: { name: string; size: number; type: string }): string | null {
  if (file.size === 0) return 'This file is empty.';
  if (file.size > KYC_MAX_FILE_BYTES) return `This file is ${formatBytes(file.size)}. The maximum is ${formatBytes(KYC_MAX_FILE_BYTES)}.`;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type || EXT_MIME[ext] || '';
  if (!(KYC_ALLOWED_MIME as readonly string[]).includes(mime)) return 'Only PDF, JPEG or PNG files are accepted.';
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const dateOnly = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "1990-04-07" → "7 Apr 1990". Calendar dates have no time zone, so format them in UTC (avoids an off-by-one day west of Greenwich). */
export const formatDateOnly = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? dateOnly.format(new Date(`${iso}T00:00:00Z`)) : iso);
