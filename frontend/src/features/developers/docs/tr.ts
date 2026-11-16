import { tIn, tServer, type Params } from '../../../i18n';

/**
 * The documentation's own translation functions (ADR-0028). They ask the documentation catalogue FIRST (`pt-BR/docs`), then the app's: generic words such as
 * "Response", "Description", "Get started" or "Payment succeeds" appear in the app and in the documentation, and each says them its own way.
 *
 *  - `t('literal')`: the interface of the documentation tab (the guard `npm run i18n:check` extracts these literals and checks `pt-BR/docs/chrome.ts`).
 *  - `tr(prose)`: a piece of PROSE from the typed data in `content/`, looked up by its English text. The texts are listed by `content/i18n.ts`
 *    (`collectDocsText`), which is what `pt-BR/docs/content.ts` is checked against, so they are not literals the generic extraction can see.
 * English (or a text with no entry) comes back unchanged. Code, paths, headers and event names are never passed through here.
 */
export const t = (source: string, params?: Params): string => tIn('docs', source, params);
export const tr = (prose: string): string => tIn('docs', prose); // i18n-ignore: documentation prose, checked by docs.i18n.test.tsx
/** A message of a request builder: the documentation's own wording first, then the server's messages (the builders validate with the API's own schema). */
export const trMessage = (message: string): string => {
  const own = tr(message);
  return own !== message ? own : tServer(message);
};
