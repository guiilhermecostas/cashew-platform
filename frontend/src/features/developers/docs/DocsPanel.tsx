import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { Mode } from '@cashew/shared';
import { Icon } from '../../../components/ui';
import { loadDocs, rich, useLocale } from '../../../i18n';
import { useMediaQuery, usePersistentState } from '../../../lib/hooks';
import { useMode } from '../../../lib/mode';
import { LANGS, buildDocTree, buildPanel, resolveTopicId, type Lang } from './content';
import { CodePanel } from './CodePanel';
import { DocsContext, DocsPlacementContext, docHref, publicLinkTo, type PanelSelection } from './context';
import { DocsNav } from './DocsNav';
import { TopicView } from './Render';
import { SearchResults } from './SearchResults';
import { Toc } from './Toc';
import { t, tr } from './tr';
import { useScrollSpy } from './useScrollSpy';
import './docs.css';

/**
 * From this width the examples move into the code panel beside the text (three columns). The page also has the app's own 232 px sidebar, so
 * the text column would be too narrow below it: narrower windows keep the code inline, in the text, like before.
 */
export const PANEL_MIN_WIDTH = 1400;

const tags = { b: (c: string) => <b>{c}</b>, code: (c: string) => <code className="mono">{c}</code> };

/** Anchor that goes through the router on a plain click (so back/forward work) and stays a real link for "open in a new tab". */
function PagerLink({ topic, dir, onGo }: { topic: { id: string; title: string }; dir: 'prev' | 'next'; onGo: (id: string) => void }) {
  const placement = useContext(DocsPlacementContext);
  return (
    <a
      className={`docs-pager-${dir}`}
      href={docHref(topic.id, undefined, placement)}
      rel={dir}
      onClick={(e) => {
        e.preventDefault();
        onGo(topic.id);
      }}
    >
      <span className="muted small">{dir === 'prev' ? t('Previous') : t('Next')}</span>
      <b>{tr(topic.title)}</b>
    </a>
  );
}

/**
 * Documentation tab (an API reference): search on top; a grouped navigation on the left (API topics carry a POST / GET badge); ONE topic at a
 * time in the middle (eyebrow, title, subtitle, "On this page", text, tables, notes, previous/next); and, on wide screens, a sticky dark code
 * panel on the right with the request (language tabs, copy) and the response. The open topic lives in the URL
 * (`?tab=docs&doc=create-payment#parameters`), so deep links and the browser's back/forward buttons work. The content is typed data in ./content.
 */
export function DocsPanel() {
  const placement = useContext(DocsPlacementContext);
  const isPublic = placement === 'public';
  // Public: always the test-mode examples (sk_test_…); the live keys are in the dashboard.
  const appMode = useMode().mode;
  const mode: Mode = isPublic ? 'test' : appMode;
  // The prose of the documentation is its own catalogue (a separate chunk): it is fetched when this tab opens, and the text waits for it, so nothing flashes in English.
  const { locale } = useLocale();
  const [textsReady, setTextsReady] = useState(locale === 'en');
  useEffect(() => {
    if (textsReady) return;
    let live = true;
    void loadDocs(locale)
      .catch(() => undefined) // offline or a stale build: the documentation is shown in English
      .finally(() => live && setTextsReady(true));
    return () => {
      live = false;
    };
  }, [locale, textsReady]);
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

  // Public page: the tab title names the open topic (the dashboard keeps its own title).
  const topicTitle = tr(topic.title);
  const pageTitle = t('Documentation');
  useEffect(() => {
    if (!isPublic) return;
    const before = document.title;
    document.title = `${topicTitle} · ${pageTitle} · Cash.ew`;
    return () => {
      document.title = before;
    };
  }, [isPublic, topicTitle, pageTitle, textsReady]);

  const wide = useMediaQuery('(min-width: 1000px)');
  const panelWidth = useMediaQuery(`(min-width: ${PANEL_MIN_WIDTH}px)`);

  // The code panel: what the topic's examples are, which one is shown, and the section being read (the panel follows it).
  const model = useMemo(() => buildPanel(topic.blocks, base), [topic, base]);
  const hasCode = model.requests.length + model.responses.length > 0;
  const showPanel = panelWidth && hasCode;
  const [picked, setPicked] = useState<PanelSelection & { topic: string }>({ topic: topicId, request: null, response: null });
  const selection: PanelSelection =
    picked.topic === topicId
      ? { request: picked.request ?? model.requests[0]?.id ?? null, response: picked.response ?? model.responses[0]?.id ?? null }
      : { request: model.requests[0]?.id ?? null, response: model.responses[0]?.id ?? null };
  const select = useCallback(
    (kind: 'request' | 'response', id: string) =>
      setPicked((p) => ({ ...(p.topic === topicId ? p : { topic: topicId, request: null, response: null }), [kind]: id })),
    [topicId],
  );
  const [reading, setReading] = useState<string>('');
  const [spy, setSpy] = useScrollSpy(topicId, topic.subs);
  // A deep link (#sub) or a click in "On this page" marks that section as the one being read right away.
  useEffect(() => {
    if (subId) setSpy(subId);
  }, [subId, setSpy]);
  useEffect(() => {
    // Reading a new section: show ITS example and ITS response (when it has them).
    if (!showPanel || spy === reading) return;
    setReading(spy);
    const req = model.requests.find((e) => e.sub === spy);
    const res = model.responses.find((e) => e.sub === spy);
    if (req) select('request', req.id);
    if (res) select('response', res.id);
  }, [spy, reading, showPanel, model, select]);
  const [browse, setBrowse] = useState(false);
  const [raw, setRaw] = useState('');
  const query = raw.trim();
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const goto = useCallback((id: string, sub?: string) => navigate(docHref(id, sub, placement)), [navigate, placement]);
  const hrefFor = useCallback((id: string, sub?: string) => docHref(id, sub, placement), [placement]);
  const linkTo = useCallback((to: string) => (isPublic ? publicLinkTo(to) : to), [isPublic]);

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

  // "/" and Ctrl/⌘ + K jump to the search box (like most docs sites); "/" is ignored while you are typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search.current?.focus();
        return;
      }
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

  const panel = useMemo(
    () => (showPanel ? { idOf: model.idOf, selection, select } : null),
    // `selection` is rebuilt every render from its parts
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showPanel, model, selection.request, selection.response, select],
  );
  const ctx = useMemo(
    () => ({ placement, lang, setLang, mode, base, goto, hrefFor, linkTo, panel }),
    [placement, lang, setLang, mode, base, goto, hrefFor, linkTo, panel],
  );
  const nav = <DocsNav tree={tree} topicId={topicId} onNavigate={() => setBrowse(false)} />;

  if (!textsReady) return <div className="skeleton" style={{ height: 240 }} aria-busy="true" />;

  return (
    <DocsContext.Provider value={ctx}>
      <div className={`docs${showPanel ? ' docs-3' : ''}`} ref={root}>
        <div className="docs-tools" role="search">
          <div className="docs-search">
            <Icon name="search" size={16} />
            <input
              ref={search}
              type="search"
              className="control"
              aria-label={t('Search the documentation')}
              placeholder={t('Search topics, methods, endpoints, error codes…  (press / )')}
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
            <kbd className="docs-kbd" aria-hidden="true">
              /
            </kbd>
          </div>
          <p className="docs-mode muted small">
            {isPublic
              ? rich(
                  'Snippets are for <b>Test mode</b>: use an <code>sk_test_</code> key. Live keys are created in the dashboard, under Developers > API keys.',
                  tags,
                )
              : mode === 'test'
                ? rich('Snippets are for <b>Test mode</b>: use an <code>sk_test_</code> key.', tags)
                : rich('Snippets are for <b>Live mode</b>: use an <code>sk_live_</code> key.', tags)}
          </p>
        </div>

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
                <span className="muted small">{t('Browse topics')}</span>
                <b>
                  {tr(group.title)} › {tr(topic.title)}
                </b>
              </span>
              <Icon name="chevron" size={16} />
            </button>
            {browse && <div id="docs-browse-panel">{nav}</div>}
          </div>
        )}

        <div className="docs-body">
          {query ? (
            <SearchResults tree={tree} query={query} onClear={clear} onOpen={() => setRaw('')} />
          ) : (
            <>
              <article className={`docs-article${showPanel ? ' has-panel' : ''}`} aria-label={t('API documentation')}>
                <div className="docs-main">
                  <TopicView
                    key={topic.id}
                    topic={topic}
                    eyebrow={group.title}
                    toc={<Toc topicId={topicId} subs={topic.subs} active={spy} onPick={setSpy} />}
                  />
                </div>
                {showPanel && <CodePanel requests={model.requests} responses={model.responses} selection={selection} onSelect={select} />}
              </article>
              <nav className="docs-pager" aria-label={t('Previous and next topics')}>
                {prev ? <PagerLink topic={prev} dir="prev" onGo={goto} /> : <span />}
                {next && <PagerLink topic={next} dir="next" onGo={goto} />}
              </nav>
            </>
          )}
          <p className="sr-only" role="status" aria-live="polite">
            {query ? t('Search results shown') : ''}
          </p>
        </div>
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
