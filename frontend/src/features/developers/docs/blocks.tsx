import type { ReactNode } from 'react';
import { CodeBlock, CopyButton, Icon, Table, Tabs, useToast, type IconName } from '../../../components/ui';
import { useDocs } from './context';
import { Highlighted, highlightLang } from './highlight';
import { Inline } from './Inline';
import { MethodBadge } from './MethodBadge';
import { TerminalDots, isShell } from './Terminal';
import { LANGS, LANG_LABEL, type HttpMethod, type Lang, type Param, type Sample, type Tone } from './content';
import { plain } from './content/text';
import { t, tr } from './tr';

/** cURL · Node.js · Python · PHP · Go switcher for one example. The choice is shared by every sample on the page. */
export function CodeTabs({ label, sample, note }: { label: string; sample: Sample; note?: ReactNode }) {
  const { lang, setLang } = useDocs();
  const available = LANGS.filter((l) => sample[l]);
  const active: Lang = available.includes(lang) ? lang : available[0]!;
  return (
    <div className="docs-code">
      <Tabs
        label={t('{label}: language', { label: tr(label) })}
        value={active}
        onChange={(l) => setLang(l as Lang)}
        items={available.map((l) => ({
          id: l,
          label: LANG_LABEL[l],
          content: (
            <div className="term" data-prompt={isShell(l) ? 'sh' : undefined}>
              <TerminalDots />
              <CodeBlock code={sample[l]!} label={t('Copy {language} example', { language: LANG_LABEL[l] })}>
                <Highlighted code={sample[l]!} lang={highlightLang(l)} />
              </CodeBlock>
            </div>
          ),
        }))}
      />
      {note}
    </div>
  );
}

/** A captioned block (JSON responses, shell scripts). */
export function Snippet({ caption, code, tone, language }: { caption: string; code: string; tone?: 'response'; language?: string }) {
  return (
    <figure className={`docs-fig${tone ? ' docs-fig-response' : ''}`}>
      <figcaption>{tr(caption)}</figcaption>
      <div className="term" data-prompt={!tone && isShell(language ?? '') ? 'sh' : undefined}>
        <TerminalDots />
        <CodeBlock code={code} label={t('Copy {name}', { name: plain(tr(caption)).toLowerCase() })}>
          <Highlighted code={code} lang={tone ? 'json' : highlightLang(language ?? '')} />
        </CodeBlock>
      </div>
    </figure>
  );
}

/**
 * "POST  /v1/payment-sessions  [copy]" and, under it, the headers the call needs as chips, then the one-line summary and the rate limit.
 * (The copy button copies the path exactly as shown.)
 */
export function EndpointLine({
  method,
  path,
  summary,
  limit,
  headers,
  optionalHeaders,
}: {
  method: HttpMethod;
  path: string;
  summary: string;
  limit?: string | undefined;
  headers?: string[] | undefined;
  optionalHeaders?: string[] | undefined;
}) {
  return (
    <div className="docs-endpoint-card">
      <div className="docs-endpoint">
        <MethodBadge method={method} />
        <code className="mono">{path}</code>
        <CopyButton value={path} label={t('Copy path {path}', { path })} />
      </div>
      <p className="docs-endpoint-summary">
        <Inline text={summary} />
      </p>
      <ul className="docs-chips" aria-label={t('Endpoint details')}>
        {(headers?.length || optionalHeaders?.length) && <li className="docs-chips-label">{t('Headers')}</li>}
        {headers?.map((h) => (
          <li key={h}>
            <code className="mono">{h}</code>
          </li>
        ))}
        {optionalHeaders?.map((h) => (
          <li key={h} className="docs-chip-optional" title={t('Optional')}>
            <code className="mono">{h}</code> <span>{t('optional')}</span>
          </li>
        ))}
        {limit && <li className="docs-chip-limit">{tr(limit)}</li>}
      </ul>
    </div>
  );
}

const CALLOUT_ICON: Record<Tone, IconName> = { info: 'info', warn: 'warning', bad: 'alert', good: 'success' };

/**
 * A note in the text: neutral for information, light orange for what is required or easy to get wrong, red for errors, green for good news.
 * (A static note, not a live region: nothing here changes while you read.)
 */
export function Callout({ tone, title, children }: { tone: Tone; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`docs-callout docs-callout-${tone}`} role="note">
      <Icon name={CALLOUT_ICON[tone]} size={16} />
      <div>
        {title && <b>{title}</b>}
        {title && children ? ' ' : null}
        {children}
      </div>
    </div>
  );
}

/** Points from the text to an example that lives in the code panel (wide screens), and shows the panel's choice. */
export function PanelPointer({ caption, selected, onShow }: { caption: string; selected: boolean; onShow: () => void }) {
  return (
    <div className="docs-pointer">
      <button type="button" className="docs-pointer-btn" aria-pressed={selected} onClick={onShow}>
        <Icon name="chevron" size={14} />
        <span>
          {t('Show in the code panel:')} <b>{plain(tr(caption))}</b>
        </span>
      </button>
    </div>
  );
}

export function Mistakes({ items }: { items: string[] }) {
  return (
    <aside className="docs-callout docs-callout-warn docs-mistakes" aria-label={t('Common mistakes')}>
      <Icon name="warning" size={16} />
      <div>
        <p className="docs-mistakes-title">{t('Common mistakes')}</p>
        <ul>
          {items.map((x) => (
            <li key={x}>
              <Inline text={x} />
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

/** A collapsible reference table (a native `<details>`). Each one is independent: there is no page-wide expand/collapse any more. */
export function Collapsible({ caption, defaultOpen, children }: { caption: string; defaultOpen: boolean; children: ReactNode }) {
  return (
    <details className="docs-collapse" open={defaultOpen}>
      <summary>{tr(caption)}</summary>
      {children}
    </details>
  );
}

export function ParamTable({
  caption,
  rows,
  collapsible,
  open,
}: {
  caption: string;
  rows: Param[];
  collapsible?: boolean | undefined;
  open?: boolean | undefined;
}) {
  const required = rows.filter((r) => r.required === true).map((r) => r.name);
  const table = (
    <Table caption={tr(caption)} className="docs-table">
      <thead>
        <tr>
          <th scope="col">{t('Field')}</th>
          <th scope="col">{t('Type')}</th>
          <th scope="col">{t('Description')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <th scope="row">
              <code className="mono">{r.name}</code>
              {r.required !== undefined && (
                <span className={`docs-req${r.required ? ' docs-req-yes' : ''}`}>
                  {r.required === true ? t('required') : r.required === false ? t('optional') : tr(r.required)}
                </span>
              )}
            </th>
            <td>
              <code className="mono">{r.type}</code>
            </td>
            <td>
              <Inline text={r.description} />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
  // "Required: amount, currency", like the reference: said once, above the request tables, so nobody has to scan for the badges.
  const note =
    required.length > 0 && /request|body|parameters/i.test(caption) ? (
      <Callout tone="warn" title={t('Required:')}>
        {required.map((n, i) => (
          <span key={n}>
            {i > 0 && ', '}
            <code className="mono">{n}</code>
          </span>
        ))}
        .
      </Callout>
    ) : null;
  const content = (
    <>
      {note}
      {table}
    </>
  );
  return collapsible ? (
    <Collapsible caption={caption} defaultOpen={open ?? true}>
      {content}
    </Collapsible>
  ) : (
    content
  );
}

export function DataTable({
  caption,
  head,
  rows,
  collapsible,
  open,
}: {
  caption: string;
  head: string[];
  rows: string[][];
  collapsible?: boolean | undefined;
  open?: boolean | undefined;
}) {
  const table = (
    <Table caption={tr(caption)} className="docs-table">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {tr(h)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) =>
              j === 0 ? (
                <th key={j} scope="row">
                  <Inline text={c} />
                </th>
              ) : (
                <td key={j}>
                  <Inline text={c} />
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </Table>
  );
  return collapsible ? (
    <Collapsible caption={caption} defaultOpen={open ?? true}>
      {table}
    </Collapsible>
  ) : (
    table
  );
}

/** Copy-link icon next to a heading: copies a deep link to the topic (or to one of its sub-sections). */
export function CopyLink({ topic, sub, title }: { topic: string; sub?: string; title: string }) {
  const { toast } = useToast();
  const { hrefFor } = useDocs();
  const copy = async () => {
    const link = `${window.location.origin}${hrefFor(topic, sub)}`;
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: t('Link copied'), description: tr(title), tone: 'good' });
    } catch {
      toast({ title: t('Could not copy the link'), tone: 'bad' });
    }
  };
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm btn-icon docs-anchor"
      aria-label={t('Copy link to {title}', { title: tr(title) })}
      onClick={() => void copy()}
    >
      <Icon name="link" size={15} />
    </button>
  );
}
