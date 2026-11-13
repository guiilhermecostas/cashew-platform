import { useRef, useState } from 'react';
import { KYC_ALLOWED_MIME, KYC_MAX_FILE_BYTES, type DocumentType, type KycDocumentDto, type KycStateDto } from '@cashew/shared';
import { Badge, Banner, Button, Icon } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useSession } from '../../lib/session';
import { deleteDocument, documentDownloadUrl, uploadDocument } from './api';
import { formatBytes, validateDocumentFile } from './files';
import { StepShell } from './StepShell';
import { DOCUMENT_LABELS } from './steps';

interface SlotProps {
  type: DocumentType;
  doc: KycDocumentDto | undefined;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onState: (k: KycStateDto) => void;
}

function DocumentSlot({ type, doc, disabled, onBusy, onState }: SlotProps) {
  const { refresh } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const copy = DOCUMENT_LABELS[type];
  const uploading = progress !== null;

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const problem = validateDocumentFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setProgress(0);
    onBusy(true);
    try {
      onState(await uploadDocument(type, file, setProgress));
    } catch (e) {
      if (isApiError(e) && e.status === 401) void refresh();
      setError(isApiError(e) ? e.message : 'The upload failed. Please try again.');
    } finally {
      setProgress(null);
      onBusy(false);
    }
  };

  const remove = async () => {
    if (!doc) return;
    setError(null);
    setRemoving(true);
    onBusy(true);
    try {
      onState(await deleteDocument(doc.id));
    } catch (e) {
      setError(isApiError(e) ? e.message : 'Could not remove the file.');
    } finally {
      setRemoving(false);
      onBusy(false);
    }
  };

  return (
    <li className="doc-slot" data-state={doc ? 'done' : 'todo'}>
      <div className="doc-head">
        <div>
          <b id={`doc-${type}`}>{copy.title}</b>
          <p className="doc-help">{copy.help}</p>
        </div>
        <Badge tone={doc ? 'good' : 'neutral'} dot>
          {doc ? 'Uploaded' : 'Required'}
        </Badge>
      </div>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-label={`${copy.title}: choose file`}
        accept={KYC_ALLOWED_MIME.join(',')}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void choose(f);
        }}
      />
      {doc && (
        <div className="doc-file">
          <div>
            <div className="doc-file-name">{doc.originalName}</div>
            <div className="muted small">
              {formatBytes(doc.sizeBytes)} · uploaded {formatDateTime(doc.uploadedAt)}
            </div>
          </div>
          <div className="doc-actions">
            <a
              className="btn btn-sm"
              href={documentDownloadUrl(doc.id)}
              rel="noopener noreferrer"
              aria-label={`Download ${doc.originalName}`}
            >
              Download
            </a>
            <Button size="sm" disabled={disabled || uploading || removing} onClick={() => input.current?.click()}>
              Replace
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled || uploading}
              loading={removing}
              loadingLabel="Removing…"
              onClick={() => void remove()}
              aria-label={`Remove ${doc.originalName}`}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
      {!doc && !uploading && (
        <div className="stack stack-2" style={{ justifyItems: 'start' }}>
          <Button
            leftIcon={<Icon name="arrow" style={{ transform: 'rotate(-90deg)' }} />}
            disabled={disabled}
            onClick={() => input.current?.click()}
          >
            Choose file
          </Button>
          <span className="muted small">PDF, JPEG or PNG · up to {formatBytes(KYC_MAX_FILE_BYTES)}</span>
        </div>
      )}
      {uploading && (
        <div className="stack stack-2" role="status">
          <progress className="progress" max={1} value={progress ?? 0} aria-label={`Uploading ${copy.title}`} />
          <span className="small muted">Uploading… {Math.round((progress ?? 0) * 100)}%</span>
        </div>
      )}
      {error && (
        <div role="alert" className="field-error">
          <Icon name="alert" />
          <span>{error}</span>
        </div>
      )}
    </li>
  );
}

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
  const byType = new Map(kyc.documents.map((d) => [d.type, d] as const));
  const others = kyc.documents.filter((d) => !kyc.requiredDocuments.includes(d.type));
  const onBusy = (b: boolean) => setBusy((n) => Math.max(0, n + (b ? 1 : -1)));

  const removeOther = async (d: KycDocumentDto) => {
    setOtherError(null);
    setRemovingId(d.id);
    try {
      onSaved(await deleteDocument(d.id));
    } catch (e) {
      setOtherError(isApiError(e) ? e.message : 'Could not remove the file.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <StepShell
      title="Upload your documents"
      description="Clear, uncropped photos or scans work best. Files are encrypted when stored and only used to verify your identity."
    >
      <ul className="doc-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {kyc.requiredDocuments.map((t) => (
          <DocumentSlot key={t} type={t} doc={byType.get(t)} disabled={busy > 0} onBusy={onBusy} onState={onSaved} />
        ))}
      </ul>
      {others.length > 0 && (
        <div className="stack stack-2" style={{ marginTop: 16 }}>
          <Banner tone="info" title="Other files on your application">
            These are not needed for your business type. You can remove them.
          </Banner>
          {otherError && <Banner tone="bad">{otherError}</Banner>}
          {others.map((d) => (
            <div key={d.id} className="doc-file">
              <div>
                <div className="doc-file-name">{d.originalName}</div>
                <div className="muted small">
                  {DOCUMENT_LABELS[d.type].title} · {formatBytes(d.sizeBytes)}
                </div>
              </div>
              <Button
                size="sm"
                variant="danger"
                loading={removingId === d.id}
                disabled={busy > 0}
                onClick={() => void removeOther(d)}
                aria-label={`Remove ${d.originalName}`}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="step-actions">
        <Button onClick={onBack} disabled={busy > 0}>
          Back
        </Button>
        <div className="row">
          {!kyc.steps.documents && <span className="muted small">Upload every required document to continue.</span>}
          <Button variant="primary" disabled={!kyc.steps.documents || busy > 0} onClick={onNext}>
            Continue
          </Button>
        </div>
      </div>
    </StepShell>
  );
}
