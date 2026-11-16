import { dateFormatter } from '../../lib/format';
/** The date part of a version: "2026-11-16.2" → "2026-11-16" (the suffix only tells two revisions of one day apart). */
export const versionDate = (version: string): string => version.slice(0, 10);

/** "2026-11-12" → "12 November 2026" (UTC, so the date never shifts with the reader's time zone). */
export function formatVersion(version: string): string {
  const d = new Date(`${versionDate(version)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return version;
  return dateFormatter({ day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}
