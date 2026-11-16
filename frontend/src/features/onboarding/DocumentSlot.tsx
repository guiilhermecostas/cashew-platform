import { useId, useRef, useState } from 'react';
import {
  KYC_ALLOWED_MIME,
  KYC_MAX_FILE_BYTES,
  type DocumentRequirementState,
  type DocumentSide,
  type KycDocumentDto,
  type KycStateDto,
} from '@cashew/shared';
import { Badge, Button, Icon } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useSession } from '../../lib/session';
import { deleteDocument, documentDownloadUrl, uploadDocument } from './api';
import { formatBytes, validateDocumentFile } from './files';
import { sharedText, sideLabel } from './sharedTexts';
import { t } from '../../i18n';

interface Props {
  requirement: DocumentRequirementState;
  /** Every file of the application (the slot picks its own). */
  documents: readonly KycDocumentDto[];
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onState: (k: KycStateDto) => void;
}

/** One file of one side: choose / replace / remove, with its own progress and error. */
function SideRow({
  requirement,
  kind,
  kindLabel,
  side,
  doc,
  disabled,
  onBusy,
  onState,
}: {
  requirement: DocumentRequirementState;
  kind: string;
  kindLabel: string;
  side: DocumentSide;
  doc: KycDocumentDto | undefined;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onState: (k: KycStateDto) => void;
}) {
  const { refresh } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const uploading = progress !== null;
  const name = t('{kind}, {side}', { kind: sharedText(kindLabel), side: sideLabel(side).toLowerCase() });
  const two = requirement.accepted.find((k) => k.kind === kind)?.sides.length !== 1;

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
      onState(await uploadDocument({ type: requirement.slot, kind, side }, file, setProgress));
    } catch (e) {
      if (isApiError(e) && e.status === 401) void refresh();
      setError(isApiError(e) ? e.message : t('The upload failed. Please try again.'));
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
      setError(isApiError(e) ? e.message : t('Could not remove the file.'));
    } finally {
      setRemoving(false);
      onBusy(false);
    }
  };

  return (
    <div className="doc-side" data-state={doc ? 'done' : 'todo'}>
      {two && <div className="doc-side-name">{sideLabel(side)}</div>}
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('{name}: choose file', { name })}
        accept={KYC_ALLOWED_MIME.join(',')}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void choose(f);
        }}
      />
      {doc && !uploading && (
        <div className="doc-file">
          <div>
            <div className="doc-file-name">{doc.originalName}</div>
            <div className="muted small">
              {t('{size} · uploaded {date}', { size: formatBytes(doc.sizeBytes), date: formatDateTime(doc.uploadedAt) })}
            </div>
          </div>
          <div className="doc-actions">
            <a
              className="btn btn-sm"
              href={documentDownloadUrl(doc.id)}
              rel="noopener noreferrer"
              aria-label={t('Download {name}', { name: doc.originalName })}
            >
              {t('Download')}
            </a>
            <Button
              size="sm"
              disabled={disabled || removing}
              onClick={() => input.current?.click()}
              aria-label={t('Replace {name}', { name })}
            >
              {t('Replace')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              loading={removing}
              loadingLabel={t('Removing…')}
              onClick={() => void remove()}
              aria-label={t('Remove {name}', { name: doc.originalName })}
            >
              {t('Remove')}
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
            aria-label={t('Choose file for {name}', { name })}
          >
            {t('Choose file')}
          </Button>
          <span className="muted small">{t('PDF, JPEG or PNG · up to {size}', { size: formatBytes(KYC_MAX_FILE_BYTES) })}</span>
        </div>
      )}
      {uploading && (
        <div className="stack stack-2" role="status">
          <progress className="progress" max={1} value={progress ?? 0} aria-label={t('Uploading {name}', { name })} />
          <span className="small muted">{t('Uploading… {percent}%', { percent: Math.round((progress ?? 0) * 100) })}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="field-error">
          <Icon name="alert" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}

/**
 * One requirement of the country's rules (identity document, proof of address…): the person picks ONE of the accepted kinds (radio group when
 * there are several) and uploads one file per side. What is complete, chosen and missing comes from the server (`DocumentRequirementState`):
 * this component only presents it. The choice made here is local until a file is uploaded (the server then keeps one kind per slot).
 */
export function DocumentSlot({ requirement: req, documents, disabled, onBusy, onState }: Props) {
  const id = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const kind = picked ?? req.chosenKind ?? (req.accepted.length === 1 ? req.accepted[0]!.kind : null);
  const rule = req.accepted.find((k) => k.kind === kind);
  const mine = documents.filter((d) => d.type === req.slot);
  const legacy = mine.filter((d) => d.kind === null);
  // Files of ANOTHER kind that the next upload will replace (the person is switching).
  const switching = !!kind && mine.some((d) => d.kind !== null && d.kind !== kind && d.counts);

  return (
    <li className="doc-slot" data-state={req.satisfied ? 'done' : 'todo'} aria-labelledby={`${id}-title`}>
      <div className="doc-head">
        <div>
          <b id={`${id}-title`}>{sharedText(req.label)}</b>
          <p className="doc-help">{sharedText(req.hint)}</p>
        </div>
        <Badge tone={req.satisfied ? 'good' : 'neutral'} dot>
          {req.satisfied ? t('Complete') : req.chosenKind && req.missingSides.length ? t('Incomplete') : t('Required')}
        </Badge>
      </div>

      {req.accepted.length > 1 ? (
        <fieldset className="doc-kinds" disabled={disabled}>
          <legend className="small muted">{t('Which document will you upload?')}</legend>
          {req.accepted.map((k) => (
            <label key={k.kind} className="doc-kind">
              <input type="radio" name={`${id}-kind`} value={k.kind} checked={kind === k.kind} onChange={() => setPicked(k.kind)} />
              <span>
                <span className="doc-kind-label">{sharedText(k.label)}</span>
                <span className="muted small doc-kind-sides">
                  {k.sides.length === 1 ? ` · ${t('one file')}` : ` · ${t('front and back')}`}
                </span>
                {k.note && <span className="muted small doc-kind-note">{sharedText(k.note)}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <div className="doc-kind-single">
          <b>{sharedText(req.accepted[0]!.label)}</b>
          {req.accepted[0]!.note && <span className="muted small"> · {sharedText(req.accepted[0]!.note)}</span>}
        </div>
      )}

      {rule && (
        <div className="doc-sides" aria-label={t('{kind}: files', { kind: sharedText(rule.label) })}>
          {rule.sides.map((side) => (
            <SideRow
              key={`${rule.kind}:${side}`}
              requirement={req}
              kind={rule.kind}
              kindLabel={rule.label}
              side={side}
              doc={mine.find((d) => d.kind === rule.kind && d.side === side && d.counts)}
              disabled={disabled}
              onBusy={onBusy}
              onState={onState}
            />
          ))}
        </div>
      )}
      {!rule && <p className="muted small">{t('Choose the document you will upload.')}</p>}
      {switching && (
        <p className="muted small" role="note">
          {t('Uploading this document replaces the files you added for the other choice.')}
        </p>
      )}
      {req.satisfied && legacy.length > 0 && (
        <p className="muted small" role="note">
          {t('Your earlier upload ({names}) is kept. Choose a document above to replace it.', {
            names: legacy.map((d) => d.originalName).join(', '),
          })}
        </p>
      )}
    </li>
  );
}
