import { createContext, useContext } from 'react';
import type { Mode } from '@cashew/shared';
import type { Lang } from './content';

export interface DocsCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  mode: Mode;
  base: string;
  /** Opens a topic (and optionally one of its sub-sections) through the URL, so back/forward and deep links work. */
  goto: (topic: string, sub?: string) => void;
  /** The URL of a topic or sub-section (for real links that can be opened in a new tab). */
  hrefFor: (topic: string, sub?: string) => string;
}
export const DocsContext = createContext<DocsCtx>({
  lang: 'curl',
  setLang: () => {},
  mode: 'test',
  base: 'http://localhost',
  goto: () => {},
  hrefFor: (topic, sub) => docHref(topic, sub),
});
export const useDocs = () => useContext(DocsContext);

/** `/developers?tab=docs&doc=create-payment#parameters`: the tab, the topic (`doc`) and optionally the sub-section (hash). */
export const docHref = (topic: string, sub?: string) =>
  `/developers?tab=docs&doc=${encodeURIComponent(topic)}${sub ? `#${encodeURIComponent(sub)}` : ''}`;
