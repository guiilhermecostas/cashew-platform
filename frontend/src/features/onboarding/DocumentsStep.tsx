import { useState } from 'react';
import { knownKindLabel, type KycDocumentDto, type KycStateDto } from '@cashew/shared';
import { Banner, Button } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { countryName } from '../../lib/countries';
import { deleteDocument } from './api';
import { DocumentSlot } from './DocumentSlot';
import { formatBytes } from './files';
import { sharedText, sideLabel } from './sharedTexts';
import { StepShell } from './StepShell';
import { t } from '../../i18n';

/** The readable name of a stored file's kind, from the country's own rules (falls back to the raw id for a kind the rules no longer list). */
const kindName = (kyc: KycStateDto, d: KycDocumentDto): string => {
  const req = kyc.documentRequirements.find((r) => r.slot === d.type);
  const kind = req?.accepted.find((k) => k.kind === d.kind);
  return sharedText(kind?.label ?? knownKindLabel(d.kind) ?? d.kind ?? t('Document'));
};

/**
 * Step 3. One card per requirement of the COUNTRY the business step saved (Brazil: RG or CNH, proof of address…). The rules, what is accepted and
 * what is complete all come from the server (`kyc.documentRequirements`); files that no longer fit after a change of country are listed so the
 * person can remove them, never deleted behind their back.
 */
export function DocumentsStep({
  kyc,
  onSaved,
  onBack,
  onNext,
}: {
  kyc: KycStateDto;
  onSaved: (k: KycStateDto) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const [busy, setBusy] = useState(0);
  const [otherError, setOtherError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const onBusy = (b: boolean) => setBusy((n) => Math.max(0, n + (b ? 1 : -1)));
  const country = kyc.country ? countryName(kyc.country) : null;
  // Files that do not count under the country's rules (the country or the business type changed after they were uploaded).
  const stale = kyc.documents.filter((d) => !d.counts);

  const removeStale = async (d: KycDocumentDto) => {
    setOtherError(null);
    setRemovingId(d.id);
    try {
      onSaved(await deleteDocument(d.id));
    } catch (e) {
      setOtherError(isApiError(e) ? e.message : t('Could not remove the file.'));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <StepShell
      title={t('Upload your documents')}
      description={
        <>
          {country ? `${t('Documents accepted in {country}.', { country })} ` : ''}
          {t('Clear, uncropped photos or scans work best. Files are encrypted when stored and only used to verify your identity.')}
        </>
      }
    >
      {kyc.documentRequirements.length === 0 ? (
        <Banner tone="warn" title={t('Choose your country first')}>
          {t('The documents we accept depend on your country and business type. Go back to the first step to choose them.')}
        </Banner>
      ) : (
        <ul className="doc-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {kyc.documentRequirements.map((r) => (
            <DocumentSlot key={r.slot} requirement={r} documents={kyc.documents} disabled={busy > 0} onBusy={onBusy} onState={onSaved} />
          ))}
        </ul>
      )}
      {stale.length > 0 && (
        <div className="stack stack-2" style={{ marginTop: 16 }}>
          <Banner tone="info" title={t('Files that do not match the rules for your country')}>
            {t('These were uploaded under other rules, so they do not count. Upload the documents listed above, or remove these files.')}
          </Banner>
          {otherError && <Banner tone="bad">{otherError}</Banner>}
          {stale.map((d) => (
            <div key={d.id} className="doc-file">
              <div>
                <div className="doc-file-name">{d.originalName}</div>
                <div className="muted small">
                  {kindName(kyc, d)}
                  {d.side ? ` · ${sideLabel(d.side).toLowerCase()}` : ''} · {formatBytes(d.sizeBytes)}
                </div>
              </div>
              <Button
                size="sm"
                variant="danger"
                loading={removingId === d.id}
                disabled={busy > 0}
                onClick={() => void removeStale(d)}
                aria-label={t('Remove {name}', { name: d.originalName })}
              >
                {t('Remove')}
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="step-actions">
        <Button onClick={onBack} disabled={busy > 0}>
          {t('Back')}
        </Button>
        <div className="row">
          {!kyc.steps.documents && <span className="muted small">{t('Upload every required document to continue.')}</span>}
          <Button variant="primary" disabled={!kyc.steps.documents || busy > 0} onClick={onNext}>
            {t('Continue')}
          </Button>
        </div>
      </div>
    </StepShell>
  );
}
