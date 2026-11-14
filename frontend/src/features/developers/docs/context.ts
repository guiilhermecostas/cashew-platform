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

export interface DocsCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  mode: Mode;
  base: string;
  /** Opens a topic (and optionally one of its sub-sections) through the URL, so back/forward and deep links work. */
  goto: (topic: string, sub?: string) => void;
  /** The URL of a topic or sub-section (for real links that can be opened in a new tab). */
  hrefFor: (topic: string, sub?: string) => string;
  /** The code panel, or null when code blocks are shown inline (narrow screens). */
  panel: PanelCtx | null;
}
export const DocsContext = createContext<DocsCtx>({
  lang: 'curl',
  setLang: () => {},
  mode: 'test',
  base: 'http://localhost',
  goto: () => {},
  hrefFor: (topic, sub) => docHref(topic, sub),
  panel: null,
});
export const useDocs = () => useContext(DocsContext);

/** `/developers?tab=docs&doc=create-payment#parameters`: the tab, the topic (`doc`) and optionally the sub-section (hash). */
export const docHref = (topic: string, sub?: string) =>
  `/developers?tab=docs&doc=${encodeURIComponent(topic)}${sub ? `#${encodeURIComponent(sub)}` : ''}`;
