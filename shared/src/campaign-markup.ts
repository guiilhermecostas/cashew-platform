/**
 * The small, SAFE markup of e-mail campaigns (ADR-0021). Raw HTML is never accepted: the author writes plain text with a handful of marks and
 * this module turns it into a typed tree (blocks of inline pieces). Both the server (to build the e-mail) and the web app (to preview it as React
 * elements) read the SAME tree, so what is previewed is what is sent, and nothing is ever injected as HTML.
 *
 *   blank line            → a new paragraph          - item              → a bullet list (consecutive lines)
 *   **bold**   *italic*   → emphasis                 [label](https://…) → a link (https only)
 *   [[button: Label | https://…]]  → ONE call-to-action button (alone on its line)
 *   {{first_name}}        → the recipient's first name ("there" when unknown)
 */
import { BRAND } from './brand.js';
export const CAMPAIGN_BODY_MAX = 8000;

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'bold'; c: Inline[] }
  | { t: 'italic'; c: Inline[] }
  | { t: 'link'; label: string; url: string }
  | { t: 'var'; name: 'first_name' };
export type Block = { t: 'p'; c: Inline[] } | { t: 'ul'; items: Inline[][] } | { t: 'cta'; label: string; url: string };
export interface ParsedMarkup {
  blocks: Block[];
  /** Human-readable problems (an invalid link, a second button…). Empty = valid. */
  errors: string[];
}

/** https only, a real host, no credentials, no spaces or control characters, bounded. Returns the normalised URL or null. */
export function safeHttpsUrl(raw: string): string | null {
  if (raw.length === 0 || raw.length > 500) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f"'<>\\]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
  return u.href;
}

const TOKEN = /\[([^\]\n]{1,100})\]\(([^)\n]{1,600})\)|\*\*([^*\n]{1,300})\*\*|\*([^*\n]{1,300})\*|\{\{first_name\}\}/g;

function parseInline(src: string, errors: string[], depth = 0): Inline[] {
  const out: Inline[] = [];
  const push = (v: string) => {
    if (v) out.push({ t: 'text', v });
  };
  let at = 0;
  TOKEN.lastIndex = 0;
  const re = new RegExp(TOKEN.source, 'g');
  for (let m = re.exec(src); m; m = re.exec(src)) {
    push(src.slice(at, m.index));
    at = re.lastIndex;
    if (m[1] !== undefined) {
      const url = safeHttpsUrl(m[2]!.trim());
      if (url) out.push({ t: 'link', label: m[1], url });
      else {
        errors.push(`The link "${m[1].slice(0, 40)}" must be a valid https:// address.`);
        push(m[0]);
      }
    } else if (m[3] !== undefined) out.push(depth < 2 ? { t: 'bold', c: parseInline(m[3], errors, depth + 1) } : { t: 'text', v: m[3] });
    else if (m[4] !== undefined) out.push(depth < 2 ? { t: 'italic', c: parseInline(m[4], errors, depth + 1) } : { t: 'text', v: m[4] });
    else out.push({ t: 'var', name: 'first_name' });
    if (m[0].length === 0) re.lastIndex++;
  }
  push(src.slice(at));
  return out;
}

const CTA = /^\[\[button:\s*([^|\]\n]{1,40}?)\s*\|\s*([^\]\n]{1,600}?)\s*\]\]$/;

export function parseCampaignMarkup(source: string): ParsedMarkup {
  const errors: string[] = [];
  const blocks: Block[] = [];
  let buttons = 0;
  if (source.length > CAMPAIGN_BODY_MAX) errors.push(`The message is longer than ${CAMPAIGN_BODY_MAX} characters.`);
  const text = source.slice(0, CAMPAIGN_BODY_MAX).replace(/\r\n?/g, '\n');
  for (const raw of text.split(/\n{2,}/)) {
    const chunk = raw.trim();
    if (!chunk) continue;
    const lines = chunk.split('\n');
    if (lines.length === 1 && CTA.test(lines[0]!)) {
      const m = CTA.exec(lines[0]!)!;
      const url = safeHttpsUrl(m[2]!);
      if (++buttons > 1) errors.push('Use only one button per message.');
      else if (!url) errors.push('The button address must be a valid https:// URL.');
      else blocks.push({ t: 'cta', label: m[1]!, url });
      continue;
    }
    if (lines.every((l) => /^- /.test(l))) {
      blocks.push({ t: 'ul', items: lines.map((l) => parseInline(l.slice(2).trim(), errors)) });
      continue;
    }
    blocks.push({ t: 'p', c: parseInline(lines.join('\n'), errors) });
  }
  if (blocks.length === 0 && errors.length === 0) errors.push('The message is empty.');
  return { blocks, errors };
}

export const escapeHtml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export interface RenderVars {
  firstName?: string | null;
}
const nameOf = (v: RenderVars) => (v.firstName?.trim() ? v.firstName.trim().slice(0, 60) : 'there');

const inlineHtml = (xs: Inline[], v: RenderVars): string =>
  xs
    .map((x) => {
      if (x.t === 'text') return escapeHtml(x.v).replace(/\n/g, '<br>');
      if (x.t === 'bold') return `<strong>${inlineHtml(x.c, v)}</strong>`;
      if (x.t === 'italic') return `<em>${inlineHtml(x.c, v)}</em>`;
      if (x.t === 'var') return escapeHtml(nameOf(v));
      return `<a href="${escapeHtml(x.url)}" style="color:${BRAND.textOnLight};" rel="noopener noreferrer">${escapeHtml(x.label)}</a>`;
    })
    .join('');

const inlineText = (xs: Inline[], v: RenderVars): string =>
  xs
    .map((x) => {
      if (x.t === 'text') return x.v;
      if (x.t === 'bold' || x.t === 'italic') return inlineText(x.c, v);
      if (x.t === 'var') return nameOf(v);
      return `${x.label} (${x.url})`;
    })
    .join('');

/** The inner HTML of the message body (inline styles only). Everything the author typed is escaped. */
export function renderCampaignBodyHtml(blocks: Block[], v: RenderVars = {}): string {
  return blocks
    .map((b) => {
      if (b.t === 'p') return `<p style="margin:0 0 16px;color:#262626;">${inlineHtml(b.c, v)}</p>`;
      if (b.t === 'ul')
        return `<ul style="margin:0 0 16px;padding-left:20px;color:#262626;">${b.items.map((i) => `<li style="margin:0 0 6px;">${inlineHtml(i, v)}</li>`).join('')}</ul>`;
      return `<p style="margin:0 0 20px;"><a href="${escapeHtml(b.url)}" rel="noopener noreferrer" style="display:inline-block;background:${BRAND.fill};color:${BRAND.onFill};text-decoration:none;font-weight:600;border-radius:8px;padding:10px 18px;">${escapeHtml(b.label)}</a></p>`;
    })
    .join('\n      ');
}

export function renderCampaignBodyText(blocks: Block[], v: RenderVars = {}): string {
  return blocks
    .map((b) => {
      if (b.t === 'p') return inlineText(b.c, v);
      if (b.t === 'ul') return b.items.map((i) => `- ${inlineText(i, v)}`).join('\n');
      return `${b.label}: ${b.url}`;
    })
    .join('\n\n');
}
