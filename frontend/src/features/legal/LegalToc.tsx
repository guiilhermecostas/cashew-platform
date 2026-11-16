import { useMediaQuery } from '../../lib/hooks';
import type { LegalSection } from './types';
import { t } from '../../i18n';

/** Table of contents: a sticky sidebar on desktop, a collapsible block above the text on small screens. */
export function LegalToc({ sections }: { sections: LegalSection[] }) {
  const small = useMediaQuery('(max-width: 900px)');
  return (
    <nav className="legal-toc" aria-label={t('Table of contents')}>
      <details className="legal-toc-details" open={!small || undefined}>
        <summary>{t('Contents')}</summary>
        <ol>
          {sections.map((s, i) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>
                <span className="legal-num">{i + 1}.</span> {s.title}
              </a>
            </li>
          ))}
        </ol>
      </details>
    </nav>
  );
}
