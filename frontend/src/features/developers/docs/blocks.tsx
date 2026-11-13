import type { ReactNode } from 'react';
import { CodeBlock, Icon, Table, Tabs, useToast } from '../../../components/ui';
import { useDocs } from './context';
import { Inline } from './Inline';
import { LANGS, LANG_LABEL, type Lang, type Param, type Sample } from './content';
import { plain } from './content/text';

/** cURL · Node.js · Python · PHP · Go switcher for one example. The choice is shared by every sample on the page. */
export function CodeTabs({ label, sample, note }: { label: string; sample: Sample; note?: ReactNode }) {
  const { lang, setLang } = useDocs();
  const available = LANGS.filter((l) => sample[l]);
  const active: Lang = available.includes(lang) ? lang : available[0]!;
  return (
    <div className="docs-code">
      <Tabs
        label={`${label}: language`}
        value={active}
        onChange={(l) => setLang(l as Lang)}
        items={available.map((l) => ({
          id: l,
          label: LANG_LABEL[l],
          content: <CodeBlock code={sample[l]!} label={`Copy ${LANG_LABEL[l]} example`} />,
        }))}
      />
      {note}
    </div>
  );
}

/** A captioned block (JSON responses, shell scripts). */
export function Snippet({ caption, code, tone }: { caption: string; code: string; tone?: 'response' }) {
  return (
    <figure className={`docs-fig${tone ? ' docs-fig-response' : ''}`}>
      <figcaption>{caption}</figcaption>
      <CodeBlock code={code} label={`Copy ${plain(caption).toLowerCase()}`} />
    </figure>
  );
}

export function EndpointCard({
  method,
  path,
  summary,
  limit,
}: {
  method: 'GET' | 'POST';
  path: string;
  summary: string;
  limit?: string | undefined;
}) {
  return (
    <div className="docs-endpoint-card">
      <div className="docs-endpoint">
        <span className={`docs-method docs-method-${method.toLowerCase()}`}>{method}</span>
        <code className="mono">{path}</code>
      </div>
      <p>
        <Inline text={summary} />
      </p>
      <ul className="docs-chips" aria-label="Endpoint details">
        <li>Bearer key</li>
        {limit && <li>{limit}</li>}
      </ul>
    </div>
  );
}

export function Mistakes({ items }: { items: string[] }) {
  return (
    <aside className="docs-mistakes" aria-label="Common mistakes">
      <p className="docs-mistakes-title">Common mistakes</p>
      <ul>
        {items.map((x) => (
          <li key={x}>
            <Inline text={x} />
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** A collapsible reference table (a native `<details>`). Each one is independent: there is no page-wide expand/collapse any more. */
export function Collapsible({ caption, defaultOpen, children }: { caption: string; defaultOpen: boolean; children: ReactNode }) {
  return (
    <details className="docs-collapse" open={defaultOpen}>
      <summary>{caption}</summary>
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
  const table = (
    <Table caption={caption} className="docs-table">
      <thead>
        <tr>
          <th scope="col">Field</th>
          <th scope="col">Type</th>
          <th scope="col">Description</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <th scope="row">
              <code className="mono">{r.name}</code>
              {r.required !== undefined && (
                <span className={`docs-req${r.required ? ' docs-req-yes' : ''}`}>
                  {r.required === true ? 'required' : r.required === false ? 'optional' : r.required}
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
  return collapsible ? (
    <Collapsible caption={caption} defaultOpen={open ?? true}>
      {table}
    </Collapsible>
  ) : (
    table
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
    <Table caption={caption} className="docs-table">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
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
      toast({ title: 'Link copied', description: title, tone: 'good' });
    } catch {
      toast({ title: 'Could not copy the link', tone: 'bad' });
    }
  };
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm btn-icon docs-anchor"
      aria-label={`Copy link to ${title}`}
      onClick={() => void copy()}
    >
      <Icon name="link" size={15} />
    </button>
  );
}
