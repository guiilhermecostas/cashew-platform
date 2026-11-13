import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '../../../components/ui';
import { useMediaQuery, usePersistentState } from '../../../lib/hooks';
import { useMode } from '../../../lib/mode';
import { LANGS, buildDocTree, resolveTopicId, type Lang } from './content';
import { DocsContext, docHref } from './context';
import { DocsNav } from './DocsNav';
import { TopicView } from './Render';
import { SearchResults } from './SearchResults';
import { Toc } from './Toc';
import './docs.css';

/** Anchor that goes through the router on a plain click (so back/forward work) and stays a real link for "open in a new tab". */
function PagerLink({ topic, dir, onGo }: { topic: { id: string; title: string }; dir: 'prev' | 'next'; onGo: (id: string) => void }) {
  return (
    <a
      className={`docs-pager-${dir}`}
      href={docHref(topic.id)}
      rel={dir}
      onClick={(e) => {
        e.preventDefault();
        onGo(topic.id);
      }}
    >
      <span className="muted small">{dir === 'prev' ? 'Previous' : 'Next'}</span>
      <b>{topic.title}</b>
    </a>
  );
}

/**
 * Documentation tab: a grouped navigation tree on the left, ONE topic at a time in the middle (with breadcrumb and previous/next) and an
 * "On this page" rail with scroll-spy on the right. The open topic lives in the URL (`?tab=docs&doc=create-payment#parameters`), so deep
 * links and the browser's back/forward buttons work. The content is typed data in ./content.
 */
export function DocsPanel() {
  const { mode } = useMode();
  // The preferred language is a harmless UI preference: it may be remembered in this browser.
  const [lang, setLang] = usePersistentState<Lang>('cw.docs.lang', 'curl', LANGS);
  const base = useMemo(() => window.location.origin, []);
  const tree = useMemo(() => buildDocTree(base), [base]);
  const topics = useMemo(() => tree.flatMap((g) => g.topics), [tree]);

  const navigate = useNavigate();
  const { hash } = useLocation();
  const [params] = useSearchParams();
  // Old links (`?tab=docs#docs-errors`) still land on the right topic.
  const legacy = hash.startsWith('#docs-') ? hash.slice('#docs-'.length) : null;
  const topicId = resolveTopicId(params.get('doc') ?? legacy, topics);
  const index = topics.findIndex((t) => t.id === topicId);
  const topic = topics[index]!;
  const group = tree.find((g) => g.id === topic.group)!;
  const rawSub = legacy ? '' : safeDecode(hash.replace(/^#/, ''));
  const subId = topic.subs.some((s) => s.id === rawSub) ? rawSub : null;
  const prev = topics[index - 1];
  const next = topics[index + 1];

  const wide = useMediaQuery('(min-width: 1000px)');
  const xwide = useMediaQuery('(min-width: 1320px)');
  const [browse, setBrowse] = useState(false);
  const [raw, setRaw] = useState('');
  const query = raw.trim();
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const goto = useCallback((id: string, sub?: string) => navigate(docHref(id, sub)), [navigate]);
  const hrefFor = useCallback((id: string, sub?: string) => docHref(id, sub), []);

  // After every navigation: jump to the sub-section, or back to the top of the topic, and move focus to the heading (not on first load).
  const handled = useRef<string | null>(null);
  useEffect(() => {
    const key = `${topicId}#${subId ?? ''}`;
    if (handled.current === key) return; // (React StrictMode runs effects twice in development)
    const initial = handled.current === null;
    handled.current = key;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (subId) {
      const el = document.getElementById(`docs-sub-${subId}`);
      el?.scrollIntoView({ behavior: reduce || initial ? 'auto' : 'smooth', block: 'start' });
      if (!initial) el?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
    } else if (!initial) {
      root.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
      document.getElementById('docs-topic-h')?.focus({ preventScroll: true });
    }
  }, [topicId, subId]);

  // "/" jumps to the search box (like most docs sites), unless you are typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      search.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const clear = useCallback(() => {
    setRaw('');
    search.current?.focus();
  }, []);

  const ctx = useMemo(() => ({ lang, setLang, mode, base, goto, hrefFor }), [lang, setLang, mode, base, goto, hrefFor]);
  const nav = <DocsNav tree={tree} topicId={topicId} subId={subId} onNavigate={() => setBrowse(false)} />;

  return (
    <DocsContext.Provider value={ctx}>
      <div className={`docs${xwide ? ' docs-3' : ''}`} ref={root}>
        {wide ? (
          <aside className="docs-side">{nav}</aside>
        ) : (
          <div className="docs-browse">
            <button
              type="button"
              className="docs-browse-btn"
              aria-expanded={browse}
              aria-controls="docs-browse-panel"
              onClick={() => setBrowse((v) => !v)}
            >
              <span>
                <span className="muted small">Browse topics</span>
                <b>
                  {group.title} › {topic.title}
                </b>
              </span>
              <Icon name="chevron" size={16} />
            </button>
            {browse && <div id="docs-browse-panel">{nav}</div>}
          </div>
        )}

        <div className="docs-body">
          <div className="docs-tools" role="search">
            <div className="docs-search">
              <Icon name="search" size={16} />
              <input
                ref={search}
                type="search"
                className="control"
                aria-label="Search the documentation"
                placeholder="Search topics, endpoints, error codes…  (press / )"
                autoComplete="off"
                spellCheck={false}
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && raw) {
                    e.preventDefault();
                    e.stopPropagation();
                    setRaw('');
                  } else if (e.key === 'ArrowDown' && query) {
                    e.preventDefault();
                    document.querySelector<HTMLElement>('a.docs-result')?.focus();
                  }
                }}
              />
            </div>
            <p className="docs-mode muted small">
              Snippets are for <b>{mode === 'test' ? 'Test' : 'Live'} mode</b>: use an{' '}
              <code className="mono">{mode === 'test' ? 'sk_test_' : 'sk_live_'}</code> key.
            </p>
          </div>

          {query ? (
            <SearchResults tree={tree} query={query} onClear={clear} onOpen={() => setRaw('')} />
          ) : (
            <>
              {!xwide && <Toc topicId={topicId} subs={topic.subs} rail={false} />}
              <nav className="docs-crumbs" aria-label="Breadcrumb">
                <ol>
                  <li>{group.title}</li>
                  <li aria-current="page">{topic.title}</li>
                </ol>
              </nav>
              <article className="docs-main" aria-label="API documentation">
                <TopicView key={topic.id} topic={topic} />
              </article>
              <nav className="docs-pager" aria-label="Previous and next topics">
                {prev ? <PagerLink topic={prev} dir="prev" onGo={goto} /> : <span />}
                {next && <PagerLink topic={next} dir="next" onGo={goto} />}
              </nav>
            </>
          )}
          <p className="sr-only" role="status" aria-live="polite">
            {query ? 'Search results shown' : ''}
          </p>
        </div>

        {xwide && !query && (
          <aside className="docs-rail">
            <Toc topicId={topicId} subs={topic.subs} rail />
          </aside>
        )}
      </div>
    </DocsContext.Provider>
  );
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}
