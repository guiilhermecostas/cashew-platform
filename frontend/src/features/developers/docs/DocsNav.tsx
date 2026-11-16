import type { MouseEvent } from 'react';
import type { DocGroup } from './content';
import { useDocs } from './context';
import { MethodBadge } from './MethodBadge';
import { t, tr } from './tr';

/**
 * The left navigation: groups > topics. API topics carry their method as a small badge on the right (POST / GET …). Items are real links (so
 * they can be opened in a new tab); a plain click goes through the router, which keeps back/forward working. `aria-current="page"` marks the
 * open topic. The sub-sections of a topic are listed under its subtitle ("On this page"), not here: this list stays short and easy to scan.
 */
export function DocsNav({ tree, topicId, onNavigate }: { tree: DocGroup[]; topicId: string; onNavigate?: () => void }) {
  const { goto, hrefFor } = useDocs();
  const go = (topic: string) => (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    goto(topic);
    onNavigate?.();
  };
  return (
    <nav className="docs-nav" aria-label={t('Documentation')}>
      <ul className="docs-nav-groups">
        {tree.map((g) => (
          <li key={g.id}>
            <p className="docs-nav-group" id={`docs-nav-${g.id}`}>
              {tr(g.title)}
            </p>
            <ul className="docs-nav-topics" aria-labelledby={`docs-nav-${g.id}`}>
              {g.topics.map((topic) => (
                <li key={topic.id}>
                  {/* The method is the link's DESCRIPTION, not part of its name: "Create a payment", described as "POST". */}
                  <a
                    href={hrefFor(topic.id)}
                    aria-current={topic.id === topicId ? 'page' : undefined}
                    aria-describedby={topic.method ? `docs-nav-m-${topic.id}` : undefined}
                    onClick={go(topic.id)}
                  >
                    <span className="docs-nav-title">{tr(topic.title)}</span>
                    {topic.method && <MethodBadge method={topic.method} id={`docs-nav-m-${topic.id}`} aria-hidden="true" />}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}
