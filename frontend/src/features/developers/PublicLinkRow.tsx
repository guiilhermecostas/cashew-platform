import { CopyButton } from '../../components/ui';
import { t } from '../../i18n';
import { PUBLIC_DOCS_PATH } from './docs/context';

/** A compact row above the Documentation tab: the address of the public documentation (no account needed), with a Copy button, to share it. */
export function PublicLinkRow() {
  const url = `${window.location.origin}${PUBLIC_DOCS_PATH}`;
  return (
    <div className="docs-public-link">
      <span className="muted small">{t('Public link')}</span>
      <a className="mono small" href={PUBLIC_DOCS_PATH} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
      <CopyButton value={url} label={t('Copy the public documentation link')} />
      <span className="muted small">{t('Anyone can open the documentation and the example project with it, without an account.')}</span>
    </div>
  );
}
