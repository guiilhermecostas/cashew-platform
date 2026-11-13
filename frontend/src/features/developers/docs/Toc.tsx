import { useEffect, useState } from 'react';
import type { DocSub } from './content';
import { useDocs } from './context';

/**
 * "On this page": the sub-sections of the open topic, with scroll-spy (aria-current marks the one being read). Shown as a sticky rail on
 * wide screens and as a disclosure above the topic otherwise.
 */
export function Toc({ topicId, subs, rail }: { topicId: string; subs: DocSub[]; rail: boolean }) {
  const { goto, hrefFor } = useDocs();
  const [active, setActive] = useState<string>(subs[0]?.id ?? '');
  const ids = subs.map((s) => s.id).join(',');

  useEffect(() => {
    setActive(ids.split(',')[0] ?? '');
    if (!ids || typeof IntersectionObserver === 'undefined') return;
    const seen = new Set<string>();
    const order = ids.split(',');
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.id.replace(/^docs-sub-/, '');
          if (e.isIntersecting) seen.add(id);
          else seen.delete(id);
        }
        const first = order.find((x) => seen.has(x));
        if (first) setActive(first);
      },
      { rootMargin: '0px 0px -65% 0px' },
    );
    for (const id of order) {
      const el = document.getElementById(`docs-sub-${id}`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [ids, topicId]);

  if (subs.length === 0) return null;

  const list = (
    <ol className="docs-toc-list">
      {subs.map((s) => (
        <li key={s.id}>
          <a
            href={hrefFor(topicId, s.id)}
            aria-current={active === s.id ? 'location' : undefined}
            onClick={(e) => {
              e.preventDefault();
              setActive(s.id);
              goto(topicId, s.id);
            }}
          >
            {s.title}
          </a>
        </li>
      ))}
    </ol>
  );

  return rail ? (
    <nav className="docs-toc" aria-label="On this page">
      <p className="docs-toc-title">On this page</p>
      {list}
    </nav>
  ) : (
    <nav className="docs-toc-inline" aria-label="On this page">
      <details>
        <summary>On this page</summary>
        {list}
      </details>
    </nav>
  );
}
