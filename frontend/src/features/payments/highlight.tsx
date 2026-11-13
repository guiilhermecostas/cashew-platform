import { Fragment } from 'react';
import { foldSearchText, splitSearchTerms } from '@cashew/shared';

/**
 * Character ranges of `text` that contain any of the (already split) search words, ignoring case and accents, merged and sorted.
 * Folding can change the length of a character ("é" → "e", "İ" → "i̇"), so positions are mapped back to the original text.
 */
export function highlightRanges(text: string, terms: readonly string[]): Array<[number, number]> {
  const needles = terms.map((t) => foldSearchText(t)).filter(Boolean);
  if (!text || needles.length === 0) return [];
  let folded = '';
  const origin: number[] = []; // folded index → index in `text` of the character it came from
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const f = foldSearchText(ch);
    for (let k = 0; k < f.length; k++) origin.push(i);
    folded += f;
    i += ch.length;
  }
  const out: Array<[number, number]> = [];
  for (const needle of needles) {
    for (let at = folded.indexOf(needle); at !== -1; at = folded.indexOf(needle, at + 1)) {
      const start = origin[at]!;
      const last = origin[at + needle.length - 1]!;
      let end = last + String.fromCodePoint(text.codePointAt(last)!).length;
      while (end < text.length && /^\p{M}/u.test(text.slice(end, end + 2))) end += String.fromCodePoint(text.codePointAt(end)!).length; // keep accents attached
      out.push([start, end]);
    }
  }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const r of out) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] <= prev[1]) prev[1] = Math.max(prev[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/**
 * `text` with the parts that match the search wrapped in <mark>. Built from React text nodes only: whatever the text or the search contains
 * (markup, script, entities) is shown as plain characters and never interpreted.
 */
export function Highlight({ text, query }: { text: string; query?: string | undefined }) {
  const ranges = query ? highlightRanges(text, splitSearchTerms(query)) : [];
  if (ranges.length === 0) return <>{text}</>;
  const parts: Array<{ s: string; hit: boolean }> = [];
  let pos = 0;
  for (const [a, b] of ranges) {
    if (a > pos) parts.push({ s: text.slice(pos, a), hit: false });
    parts.push({ s: text.slice(a, b), hit: true });
    pos = b;
  }
  if (pos < text.length) parts.push({ s: text.slice(pos), hit: false });
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p.hit ? <mark className="pay-hl">{p.s}</mark> : p.s}</Fragment>
      ))}
    </>
  );
}
