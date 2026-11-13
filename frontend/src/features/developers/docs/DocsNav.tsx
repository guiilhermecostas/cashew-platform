import type { MouseEvent } from 'react';
import type { DocGroup } from './content';
import { useDocs } from './context';

/**
 * The left navigation tree: groups > topics > (for the open topic) its sub-sections. Items are real links (so they can be opened in a new
 * tab); a plain click goes through the router, which keeps back/forward working. `aria-current="page"` marks the open topic.
 */
export function DocsNav({
  tree,
  topicId,
  subId,
  onNavigate,
}: {
  tree: DocGroup[];
  topicId: string;
  subId: string | null;
  onNavigate?: () => void;
}) {
  const { goto, hrefFor } = useDocs();
  const go = (topic: string, sub?: string) => (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    goto(topic, sub);
    onNavigate?.();
  };
  return (
    <nav className="docs-nav" aria-label="Documentation">
      <ul className="docs-nav-groups">
        {tree.map((g) => (
          <li key={g.id}>
            <p className="docs-nav-group" id={`docs-nav-${g.id}`}>
              {g.title}
            </p>
            <ul className="docs-nav-topics" aria-labelledby={`docs-nav-${g.id}`}>
              {g.topics.map((t) => {
                const open = t.id === topicId;
                return (
                  <li key={t.id}>
                    <a href={hrefFor(t.id)} aria-current={open && !subId ? 'page' : open ? 'true' : undefined} onClick={go(t.id)}>
                      {t.title}
                    </a>
                    {open && t.subs.length > 0 && (
                      <ul className="docs-nav-subs">
                        {t.subs.map((s) => (
                          <li key={s.id}>
                            <a href={hrefFor(t.id, s.id)} aria-current={subId === s.id ? 'location' : undefined} onClick={go(t.id, s.id)}>
                              {s.title}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}
