import { createContext, useContext } from 'react';
import type { Mode } from '@cashew/shared';
import type { Block, Lang } from './content';

/** Which example the code panel shows (ids come from `buildPanel`). */
export interface PanelSelection {
  request: string | null;
  response: string | null;
}
/** Present only while the code panel is on screen (wide screens): code blocks then live in the panel and the text points at them. */
export interface PanelCtx {
  idOf: (b: Block) => string | null;
  selection: PanelSelection;
  select: (kind: 'request' | 'response', id: string) => void;
}

/**
 * Where the documentation is shown: `app` = the Documentation tab of the signed-in dashboard (`/developers?tab=docs`); `public` = the page anyone can open
 * without an account (`/docs`). The public one makes no API call, shows test-mode examples and replaces every action that needs an account by a sign-in link.
 */
export type DocsPlacement = 'app' | 'public';
export const DocsPlacementContext = createContext<DocsPlacement>('app');
export const useDocsPlacement = () => useContext(DocsPlacementContext);

export interface DocsCtx {
  placement: DocsPlacement;
  lang: Lang;
  setLang: (l: Lang) => void;
  mode: Mode;
  base: string;
  /** Opens a topic (and optionally one of its sub-sections) through the URL, so back/forward and deep links work. */
  goto: (topic: string, sub?: string) => void;
  /** The URL of a topic or sub-section (for real links that can be opened in a new tab). */
  hrefFor: (topic: string, sub?: string) => string;
  /** Where a link to a dashboard page (`/developers`, `/payments?create=1`…) leads from here: itself in the app; the Example project tab or the sign-in page (which comes back to it) in public. */
  linkTo: (to: string) => string;
  /** The code panel, or null when code blocks are shown inline (narrow screens). */
  panel: PanelCtx | null;
}
export const DocsContext = createContext<DocsCtx>({
  placement: 'app',
  lang: 'curl',
  setLang: () => {},
  mode: 'test',
  base: 'http://localhost',
  goto: () => {},
  hrefFor: (topic, sub) => docHref(topic, sub),
  linkTo: (to) => to,
  panel: null,
});
export const useDocs = () => useContext(DocsContext);

/** The public documentation page. */
export const PUBLIC_DOCS_PATH = '/docs';

/**
 * `/developers?tab=docs&doc=create-payment#parameters` in the app, `/docs?doc=create-payment#parameters` in public: the tab (app only), the topic (`doc`)
 * and optionally the sub-section (hash).
 */
export const docHref = (topic: string, sub?: string, placement: DocsPlacement = 'app') =>
  `${placement === 'public' ? `${PUBLIC_DOCS_PATH}?` : '/developers?tab=docs&'}doc=${encodeURIComponent(topic)}${sub ? `#${encodeURIComponent(sub)}` : ''}`;

/** The destination of a dashboard link for people who are not signed in: the public Example project tab, or the sign-in page, which returns to the target. */
export function publicLinkTo(to: string): string {
  if (to === '/developers?tab=example') return `${PUBLIC_DOCS_PATH}?tab=example`;
  return `/login?next=${encodeURIComponent(to)}`;
}
