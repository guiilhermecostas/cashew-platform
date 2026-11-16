import { CopyButton } from '../../components/ui';
import { Inline } from './Inline';
import type { LegalSection } from './types';
import { t } from '../../i18n';

/** One numbered section: heading with an anchor + copy-link button, numbered clauses (1.1, 1.2…), and lists. */
export function LegalSectionView({ section, number, path }: { section: LegalSection; number: number; path: string }) {
  let clause = 0;
  return (
    <section id={section.id} className="legal-section" aria-labelledby={`${section.id}-h`}>
      <h2 id={`${section.id}-h`} className="legal-h2">
        <a href={`#${section.id}`} className="legal-anchor">
          <span className="legal-num">{number}.</span> {section.title}
        </a>
        <span className="legal-copy">
          <CopyButton
            value={`${window.location.origin}${path}#${section.id}`}
            label={t('Copy link to section {number}, {title}', { number, title: section.title })}
          />
        </span>
      </h2>
      {section.blocks.map((b, i) => {
        if (b.kind === 'list') {
          const List = b.ordered ? 'ol' : 'ul';
          return (
            <List key={i} className="legal-list">
              {b.items.map((it) => (
                <li key={it}>
                  <Inline text={it} />
                </li>
              ))}
            </List>
          );
        }
        clause++;
        return (
          <p key={i} className="legal-clause">
            <span className="legal-clause-no" aria-hidden="true">
              {number}.{clause}
            </span>
            <span>
              <Inline text={b.text} />
            </span>
          </p>
        );
      })}
    </section>
  );
}
