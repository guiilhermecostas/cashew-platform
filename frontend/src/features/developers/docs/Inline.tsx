import { Fragment, type ReactNode } from 'react';
import { useDocs } from './context';
import { tr } from './tr';

const TOKEN = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;

/**
 * Renders the Markdown subset used by the docs data (`code`, **bold**, [topic](#topic-id), [sub-section](#topic-id/sub-id) or [label](https://…)).
 * Everything becomes React elements: nothing is ever interpreted as HTML.
 */
export function Inline({ text }: { text: string }): ReactNode {
  const { goto, hrefFor } = useDocs();
  return tr(text)
    .split(TOKEN)
    .map((part, i) => {
      if (!part) return null;
      if (part.startsWith('`') && part.endsWith('`') && part.length > 1)
        return (
          <code key={i} className="mono">
            {part.slice(1, -1)}
          </code>
        );
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (m) {
        const [, label, href] = m as unknown as [string, string, string];
        if (href.startsWith('#')) {
          const [topic = '', sub] = href.slice(1).split('/');
          return (
            <a
              key={i}
              href={hrefFor(topic, sub)}
              onClick={(e) => {
                e.preventDefault();
                goto(topic, sub);
              }}
            >
              {label}
            </a>
          );
        }
        if (href.startsWith('https://'))
          return (
            <a key={i} href={href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          );
        return <Fragment key={i}>{label}</Fragment>;
      }
      return <Fragment key={i}>{part}</Fragment>;
    });
}
