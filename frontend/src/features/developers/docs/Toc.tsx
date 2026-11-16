import type { DocSub } from './content';
import { useDocs } from './context';
import { t, tr } from './tr';

/**
 * "On this page": the sub-sections of the open topic as one compact line of links under the subtitle (the one being read is marked with
 * `aria-current="location"`). Real links, so they open in a new tab too; a plain click goes through the router.
 */
export function Toc({ topicId, subs, active, onPick }: { topicId: string; subs: DocSub[]; active: string; onPick: (id: string) => void }) {
  const { goto, hrefFor } = useDocs();
  if (subs.length < 2) return null;
  return (
    <nav className="docs-toc-inline" aria-label={t('On this page')}>
      <span className="docs-toc-title" aria-hidden="true">
        {t('On this page')}
      </span>
      <ol className="docs-toc-list">
        {subs.map((s) => (
          <li key={s.id}>
            <a
              href={hrefFor(topicId, s.id)}
              aria-current={active === s.id ? 'location' : undefined}
              onClick={(e) => {
                e.preventDefault();
                onPick(s.id);
                goto(topicId, s.id);
              }}
            >
              {tr(s.title)}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
