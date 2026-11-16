import { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { Button, EmptyState, LinkButton } from '../components/ui';
import { t } from '../i18n';

const CHUNK_ERROR =
  /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|loading (css )?chunk \S+ failed/i;
const RELOAD_KEY = 'cw.chunk-reload';
const RELOAD_COOLDOWN_MS = 30_000;

/** A lazy page failed to download: typically a new release (or a dev-server restart) replaced the files this tab still points to. */
export const isChunkLoadError = (e: unknown): boolean => CHUNK_ERROR.test(e instanceof Error ? e.message : typeof e === 'string' ? e : '');

/**
 * Route-level error screen (React Router `errorElement`). Replaces the library's technical "Unexpected Application Error" page.
 * Nothing about the error is shown to the user; a stale-chunk error reloads the page once (at most once per 30 s, so it can never loop).
 */
export function RouteError() {
  const error = useRouteError();
  const stale = isChunkLoadError(error);

  useEffect(() => {
    if (!stale) return;
    try {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      if (Date.now() - last < RELOAD_COOLDOWN_MS) return;
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      window.location.reload();
    } catch {
      /* storage blocked: the manual button below still works */
    }
  }, [stale]);

  return (
    <div role="alert" style={{ minHeight: '50vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <EmptyState
        icon="alert"
        title={stale ? t('This page needs a refresh') : t('Something went wrong')}
        description={
          stale
            ? t('Cash.ew was updated while this tab was open. Reload to get the latest version.')
            : t('We could not show this page. Reloading usually fixes it; if it keeps happening, contact support.')
        }
        action={
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Button variant="primary" onClick={() => window.location.reload()}>
              {t('Reload page')}
            </Button>
            <LinkButton to="/" variant="secondary">
              {t('Back to Cash.ew')}
            </LinkButton>
          </div>
        }
      />
    </div>
  );
}
