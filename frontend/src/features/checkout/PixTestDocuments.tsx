import type { CheckoutPublicDto } from '@cashew/shared';
import { CopyButton } from '../../components/ui';
import { t } from '../../i18n';
import { maskTaxId } from './pixFormat';

/**
 * The simulator's CPF numbers (TEST mode only). Reference text with copy buttons, like the test cards: none of them belongs to a person, and no bank
 * ever sees them. Any other valid CPF or CNPJ also pays after a few seconds.
 */
export function PixTestDocuments({ documents }: { documents: CheckoutPublicDto['pixTestDocuments'] }) {
  if (!documents?.length) return null;
  return (
    <section className="testcards" aria-label={t('Pix test documents')}>
      <h3 className="testcards-title">{t('Pix test documents')}</h3>
      <ul className="testcards-list">
        {documents.map((d) => (
          <li key={d.document} className="testcard">
            <div className="testcard-main">
              <code className="mono testcard-num">{maskTaxId(d.document)}</code>
              <span className="muted testcard-brand">{t(d.timing)}</span>
            </div>
            <span className="testcard-outcome">{t(d.outcome)}</span>
            <CopyButton value={d.document} label={t('Copy test document {document}', { document: maskTaxId(d.document) })} />
          </li>
        ))}
      </ul>
      <p className="muted small">{t('Any other valid CPF or CNPJ pays after a few seconds.')}</p>
    </section>
  );
}
