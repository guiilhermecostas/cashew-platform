import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LEGAL_PATHS } from '@cashew/shared';
import { useDocumentTitle } from '../../lib/hooks';
import { formatVersion, versionDate } from './format';
import { LegalSectionView } from './LegalSectionView';
import { LegalToc } from './LegalToc';
import type { LegalDoc } from './types';
import './legal.css';
import { currentLocale, rich, t } from '../../i18n';

/** A complete legal document: title, "last updated", table of contents and the numbered sections. */
export function LegalDocument({ doc }: { doc: LegalDoc }) {
  useDocumentTitle(doc.title);
  const { hash } = useLocation();
  const path = LEGAL_PATHS[doc.id];
  const other =
    doc.id === 'terms' ? { to: LEGAL_PATHS.privacy, label: t('Privacy Policy') } : { to: LEGAL_PATHS.terms, label: t('Terms of Service') };

  // The page is lazy-loaded, so the browser has already tried (and failed) to scroll to the fragment.
  useEffect(() => {
    if (hash.length > 1) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);

  return (
    <div className="legal-wrap">
      <LegalToc sections={doc.sections} />
      <article className="legal-doc">
        <header className="legal-head">
          <h1>{doc.title}</h1>
          {currentLocale() !== 'en' && <p className="legal-updated">{t('The legal documents are available in English.')}</p>}
          <p className="legal-updated">
            {rich(
              'Last updated: <time>{date}</time>',
              { time: (date) => <time dateTime={versionDate(doc.version)}>{date}</time> },
              { date: formatVersion(doc.version) },
            )}
          </p>
          <p className="legal-summary">{doc.summary}</p>
        </header>
        {doc.sections.map((s, i) => (
          <LegalSectionView key={s.id} section={s} number={i + 1} path={path} />
        ))}
        <p className="legal-also">
          {rich('See also our <link>{name}</link>.', { link: (name) => <Link to={other.to}>{name}</Link> }, { name: other.label })}
        </p>
      </article>
    </div>
  );
}
