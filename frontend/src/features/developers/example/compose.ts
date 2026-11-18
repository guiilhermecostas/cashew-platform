/**
 * Small, strict text edits used to build the example projects from one base project (see project.ts). Every anchor must be found EXACTLY
 * ONCE, otherwise the edit throws: a change to the base files can therefore never silently break a variant (the tests build them all).
 */

function once(text: string, anchor: string): number {
  const first = text.indexOf(anchor);
  if (first < 0) throw new Error(`Anchor not found: ${JSON.stringify(anchor.slice(0, 60))}`);
  if (text.indexOf(anchor, first + 1) >= 0) throw new Error(`Anchor found more than once: ${JSON.stringify(anchor.slice(0, 60))}`);
  return first;
}

/** Replaces the one occurrence of `find`. */
export function replaceOnce(text: string, find: string, to: string): string {
  const at = once(text, find);
  return text.slice(0, at) + to + text.slice(at + find.length);
}

/** Replaces everything from `from` (included) up to `until` (not included) with `to`. */
export function replaceRegion(text: string, from: string, until: string, to: string): string {
  const start = once(text, from);
  const end = once(text, until);
  if (end <= start) throw new Error(`Region ends before it starts: ${JSON.stringify(from.slice(0, 60))}`);
  return text.slice(0, start) + to + text.slice(end);
}

/** Inserts `add` right before the one occurrence of `anchor`. */
export function insertBefore(text: string, anchor: string, add: string): string {
  return replaceOnce(text, anchor, add + anchor);
}

/** Inserts `add` right after the one occurrence of `anchor`. */
export function insertAfter(text: string, anchor: string, add: string): string {
  return replaceOnce(text, anchor, anchor + add);
}
