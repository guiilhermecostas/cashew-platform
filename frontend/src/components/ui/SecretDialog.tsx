import { useEffect, useState, type ReactNode } from 'react';
import { Banner } from './Feedback';
import { Button } from './Button';
import { Checkbox } from './Checkbox';
import { CopyButton } from './Code';
import { Icon } from './Icon';
import { Dialog } from './Overlay';
import './security-ui.css';
import { t } from '../../i18n';

export interface SecretDialogProps {
  open: boolean;
  /** Parent must clear the secret from its state here. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** Headline of the warning banner, e.g. "Copy your key now — you won't see it again". */
  warning: ReactNode;
  warningDetail?: ReactNode;
  /** One secret (API key, signing secret)… */
  value?: string;
  /** …or several (backup codes). */
  values?: string[];
  valueLabel: string;
  /** When set, a "download as .txt" button is shown. */
  downloadName?: string;
  /** When set, the dialog cannot be closed until this checkbox is ticked ("I saved them"). */
  ackLabel?: string;
  doneLabel?: string;
}

/** Shows a secret exactly once. Render it only while the secret is in the parent's state: closing must clear it. Never persisted, never logged. */
export function SecretDialog({
  open,
  onClose,
  title,
  description,
  warning,
  warningDetail,
  value,
  values,
  valueLabel,
  downloadName,
  ackLabel,
  doneLabel = t('Done'),
}: SecretDialogProps) {
  const [acked, setAcked] = useState(false);
  const [nudge, setNudge] = useState(false);
  useEffect(() => {
    if (!open) {
      setAcked(false);
      setNudge(false);
    }
  }, [open]);
  const canClose = !ackLabel || acked;
  const attemptClose = () => {
    if (canClose) onClose();
    else setNudge(true);
  };
  const copyValue = values ? values.join('\n') : (value ?? '');

  const download = () => {
    const url = URL.createObjectURL(new Blob([copyValue + '\n'], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName ?? 'secret.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog
      open={open}
      onClose={attemptClose}
      title={title}
      description={description}
      dismissable={false}
      footer={
        <Button variant="primary" onClick={attemptClose} disabled={!canClose} data-testid="secret-done">
          {doneLabel}
        </Button>
      }
    >
      <div className="stack">
        <Banner tone="warn" title={warning}>
          {warningDetail}
        </Banner>
        <div>
          <div className="field-label" id="secret-label">
            {valueLabel}
          </div>
          {values ? (
            <ol className="secret-grid" aria-labelledby="secret-label">
              {values.map((v) => (
                <li key={v}>
                  <code>{v}</code>
                </li>
              ))}
            </ol>
          ) : (
            <div className="secret-box" role="group" aria-labelledby="secret-label">
              <code className="secret-value" tabIndex={0}>
                {value}
              </code>
            </div>
          )}
          <div className="row wrap" style={{ marginTop: 8, gap: 8 }}>
            <span className="row" style={{ gap: 2 }}>
              <CopyButton
                value={copyValue}
                label={values ? t('Copy all codes') : t('Copy {what}', { what: valueLabel.toLowerCase() })}
                variant="secondary"
              />
              <span className="small muted">{t('Copy')}</span>
            </span>
            {downloadName && (
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Icon name="arrow" style={{ transform: 'rotate(90deg)' }} />}
                onClick={download}
              >
                {t('Download as .txt')}
              </Button>
            )}
          </div>
        </div>
        {ackLabel && (
          <Checkbox
            label={ackLabel}
            checked={acked}
            onChange={(e) => {
              setAcked(e.target.checked);
              setNudge(false);
            }}
            error={nudge ? t('Confirm that you saved this before closing.') : undefined}
          />
        )}
      </div>
    </Dialog>
  );
}
