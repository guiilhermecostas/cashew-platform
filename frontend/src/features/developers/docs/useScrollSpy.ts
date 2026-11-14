import { useEffect, useState } from 'react';
import type { DocSub } from './content';

/**
 * Which sub-section of the open topic is being read (the first one in view, near the top of the screen). Returns `[active, setActive]`:
 * a click on "On this page" sets it right away, the observer keeps it up to date while scrolling.
 */
export function useScrollSpy(topicId: string, subs: DocSub[]): [string, (id: string) => void] {
  const ids = subs.map((s) => s.id).join(',');
  const [active, setActive] = useState<string>(subs[0]?.id ?? '');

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

  return [active, setActive];
}
