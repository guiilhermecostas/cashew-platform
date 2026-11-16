import { useSyncExternalStore } from 'react';
import { isStaleBuild, subscribeStaleBuild } from '../lib/build';
import { Button } from './ui';
import { t } from '../i18n';

/** Shown when the server is running a newer version than this open page (see lib/build.ts). Never blocks anything: reloading is the person's call. */
export function StaleBuildNotice() {
  const stale = useSyncExternalStore(subscribeStaleBuild, isStaleBuild, () => false);
  if (!stale) return null;
  return (
    <div className="stale-build" role="status" aria-live="polite">
      <span>{t('A new version of Cash.ew is available. Reload to update; you may be asked to sign in again.')}</span>
      <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
        {t('Reload')}
      </Button>
    </div>
  );
}
