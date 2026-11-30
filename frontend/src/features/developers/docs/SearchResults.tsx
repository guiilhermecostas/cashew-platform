import { useMemo, type KeyboardEvent } from 'react';
import { Button, EmptyState } from '../../../components/ui';
import type { DocGroup } from './content';
import { plain, sectionText, subTexts } from './content/text';
import { useDocs } from './context';
import { t, tr } from './tr';

export interface Hit {
  group: string;
  topic: string;
  title: string;
  lead: string;
  /** The English lead as written in the content (the key of its translation); `lead` is its plain-text form. */
  leadSource: string;
  sub?: { id: string; title: string };
}

/** Topics (grouped, in reading order) whose text contains EVERY word of the query. Pure: used by the panel and by tests. */
export function searchTopics(tree: DocGroup[], base: string, query: string): Array<{ group: DocGroup; hits: Hit[] }> {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const has = (text: string) => terms.every((term) => text.includes(term));
  // What the reader SEES (the language of the screen) and what the API calls things (English): a word of either finds the topic.
  const both = (english: string, shown: string) => (english === shown ? english : `${english} ${shown}`);
  return tree
    .map((group) => ({
      group,
      hits: group.topics
        .filter((topic) => has(both(sectionText(topic, base), sectionText(topic, base, tr))))
        .map<Hit>((topic) => {
          const shown = subTexts(topic, base, tr);
          const sub = subTexts(topic, base).find((s, i) => has(both(s.text, shown[i]?.text ?? s.text)));
          return {
            group: group.title,
            topic: topic.id,
            title: topic.title,
            lead: plain(topic.lead),
            leadSource: topic.lead,
            ...(sub ? { sub: { id: sub.id, title: sub.title } } : {}),
          };
        }),
    }))
    .filter((g) => g.hits.length > 0);
}

/** Search results, grouped like the navigation. Keyboard: Arrow Up/Down, Home/End move between results; Escape clears the search. */
export function SearchResults({
  tree,
  query,
  onClear,
  onOpen,
}: {
  tree: DocGroup[];
  query: string;
  onClear: () => void;
  onOpen: () => void;
}) {
  const { base, goto, hrefFor } = useDocs();
  const groups = useMemo(() => searchTopics(tree, base, query), [tree, base, query]);

  if (groups.length === 0)
    return (
      <EmptyState
        icon="search"
        title={t('Nothing matches your search')}
        description={t('Try another word, such as idempotency, refund, 429, pix or brl.')}
        action={<Button onClick={onClear}>{t('Clear search')}</Button>}
      />
    );

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const links = Array.from(e.currentTarget.querySelectorAll<HTMLAnchorElement>('a.docs-result'));
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    const to =
      e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? links.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    links[Math.min(Math.max(to, 0), links.length - 1)]?.focus();
  };

  return (
    <div className="docs-results" role="region" aria-label={t('Search results')} onKeyDown={onKey}>
      {groups.map(({ group, hits }) => (
        <section key={group.id} aria-label={tr(group.title)}>
          <h3 className="docs-results-group">{tr(group.title)}</h3>
          <ul>
            {hits.map((h) => (
              <li key={h.topic}>
                <a
                  className="docs-result"
                  href={hrefFor(h.topic, h.sub?.id)}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpen();
                    goto(h.topic, h.sub?.id);
                  }}
                >
                  <span className="docs-result-title">{tr(h.title)}</span>
                  {h.sub && <span className="docs-result-sub"> › {tr(h.sub.title)}</span>}
                  <span className="docs-result-lead">{plain(tr(h.leadSource))}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
