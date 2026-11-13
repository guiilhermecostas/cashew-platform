import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LEGAL_PATHS } from '@cashew/shared';
import { useDocumentTitle } from '../../lib/hooks';
import { formatVersion } from './format';
import { LegalSectionView } from './LegalSectionView';
import { LegalToc } from './LegalToc';
import type { LegalDoc } from './types';
import './legal.css';

/** A complete legal document: title, "last updated", table of contents and the numbered sections. */
export function LegalDocument({ doc }: { doc: LegalDoc }) {
  useDocumentTitle(doc.title);
  const { hash } = useLocation();
  const path = LEGAL_PATHS[doc.id];
  const other =
    doc.id === 'terms' ? { to: LEGAL_PATHS.privacy, label: 'Privacy Policy' } : { to: LEGAL_PATHS.terms, label: 'Terms of Service' };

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
          <p className="legal-updated">
            Last updated: <time dateTime={doc.version}>{formatVersion(doc.version)}</time>
          </p>
          <p className="legal-summary">{doc.summary}</p>
        </header>
        {doc.sections.map((s, i) => (
          <LegalSectionView key={s.id} section={s} number={i + 1} path={path} />
        ))}
        <p className="legal-also">
          See also our <Link to={other.to}>{other.label}</Link>.
        </p>
      </article>
    </div>
  );
}
