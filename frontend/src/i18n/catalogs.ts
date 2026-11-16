import { DEFAULT_LOCALE, type LocaleCode } from './locales';
import { activate, extend, setLayer, type Catalogue } from './runtime';

/**
 * Where the catalogues of each language are loaded from. They are separate chunks, fetched only for the people who chose that language; English has none.
 *  - `app`  everything on the screens of the dashboard, sign-in, checkout (one chunk per language);
 *  - `docs` the documentation prose (a second chunk, fetched when the documentation is opened).
 */
type Loader = () => Promise<{ default: Catalogue; serverKeys?: readonly string[] }>;
type Translated = Exclude<LocaleCode, 'en'>;
const LOADERS: Record<Translated, Record<'app' | 'docs', Loader>> = {
  'pt-BR': { app: () => import('./pt-BR/index'), docs: () => import('./pt-BR/docs') },
};

const cache = new Map<string, Catalogue>();
const serverKeysOf = new Map<string, readonly string[]>();
const get = async (locale: LocaleCode, part: 'app' | 'docs'): Promise<Catalogue> => {
  if (locale === DEFAULT_LOCALE) return {};
  const key = `${locale}:${part}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const mod = await LOADERS[locale as Translated][part]();
  if (mod.serverKeys) serverKeysOf.set(key, mod.serverKeys);
  cache.set(key, mod.default);
  return mod.default;
};

/** Fetches what the screens need in this language (cached for the rest of the visit). Used before switching, so nothing flashes in the old language. */
export const loadApp = (locale: LocaleCode) => get(locale, 'app');
/** Warms the chunk (a hover on the language menu): the switch itself is then instant. */
export const prefetch = (locale: LocaleCode): void => void loadApp(locale).catch(() => undefined);

/** The documentation's texts: a layer of their own (they win on the documentation's screens), and what the app does not say yet is added to the language. */
function applyDocs(c: Catalogue): void {
  setLayer('docs', c);
  extend(c);
}

/** Makes `locale` the language of the runtime. */
export async function setActiveLocale(locale: LocaleCode): Promise<void> {
  const app = await loadApp(locale);
  activate(locale, [app], serverKeysOf.get(`${locale}:app`));
  if (locale !== DEFAULT_LOCALE && cache.has(`${locale}:docs`)) applyDocs(cache.get(`${locale}:docs`)!);
}

/** The documentation prose of the active language (call when the documentation opens; English has none). */
export async function loadDocs(locale: LocaleCode): Promise<void> {
  if (locale !== DEFAULT_LOCALE) applyDocs(await get(locale, 'docs'));
}
