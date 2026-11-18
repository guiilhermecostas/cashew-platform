import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FACE_STEPS, type AdminFaceDto, type FaceStatus, type FaceStep } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, useToast, type Tone } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime, mmss } from '../../lib/format';
import { msg, t } from '../../i18n';
import { ADMIN_KEY, faceVideoUrl, resendFaceEmail } from './api';
import { KeyValues } from './components';
import { formatBytes } from './labels';

/** What the reviewer reads in the badge. `not_sent` = required, but no e-mail went out (the feature was off when the person submitted). */
type Shown = FaceStatus | 'not_sent' | 'not_required';

const SHOWN_LABEL: Record<Shown, string> = {
  none: msg('Not required'),
  not_required: msg('Not required'),
  not_sent: msg('No e-mail sent yet'),
  sent: msg('Waiting for the e-mail link'),
  opened: msg('Link opened'),
  expired: msg('Link expired'),
  recorded: msg('Recorded'),
};
const SHOWN_TONE: Record<Shown, Tone> = {
  none: 'neutral',
  not_required: 'neutral',
  not_sent: 'warn',
  sent: 'info',
  opened: 'info',
  expired: 'warn',
  recorded: 'good',
};

/** The words on the buttons that jump to a movement. The step names are API values: they are not shown as they are. */
const STEP_LABEL: Record<FaceStep, string> = { left: msg('Left'), right: msg('Right'), smile: msg('Smile') };

/**
 * The state the reviewer should read now: the server computes `expired` when the page is loaded, but a page left open past `expiresAt` must not
 * keep saying "Waiting for the link" (the link no longer works).
 */
export function shownStatus(face: AdminFaceDto, now = Date.now()): Shown {
  if (!face.required && face.status === 'none') return 'not_required';
  if (face.status === 'none') return 'not_sent';
  if ((face.status === 'sent' || face.status === 'opened') && face.expiresAt && Date.parse(face.expiresAt) <= now) return 'expired';
  return face.status;
}

/** Whether a new e-mail makes sense: the person has not recorded yet (a recording is final for the application). */
export const canResend = (face: AdminFaceDto): boolean => face.required && face.status !== 'recorded';

/**
 * "Face verification" (ADR-0031), next to the documents of a Brazilian application: where the check stands, the recording the person made on their
 * phone, and buttons to jump to each movement (left, right, smile). It is a guided recording that the reviewer compares with the documents: nothing here
 * matches faces by itself. The video is played from the staff endpoint (same origin, cookie), decrypted only while it streams; each view is audited.
 */
export function FaceVerificationCard({
  accountId,
  face,
  mayResend,
}: {
  accountId: string;
  face: AdminFaceDto;
  /** The reviewer may send a new e-mail (kyc:review, and the application is still waiting for a decision). */
  mayResend: boolean;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  const shown = shownStatus(face);
  const recorded = face.status === 'recorded' && face.video !== null;

  const jump = (step: FaceStep) => {
    const el = video.current;
    const s = face.video?.steps.find((x) => x.step === step);
    if (!el || !s) return;
    el.currentTime = s.startMs / 1000;
    // Autoplay is allowed here (a click by the reviewer); a refusal must not break the page.
    void Promise.resolve(el.play()).catch(() => undefined);
  };

  const resend = async () => {
    setSending(true);
    setFailure(null);
    try {
      await resendFaceEmail(accountId);
      toast({ title: t('A new e-mail was sent'), tone: 'good' });
      await qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
    } catch (e) {
      setFailure(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    } finally {
      setSending(false);
      setConfirming(false);
    }
  };

  const items = [
    { label: t('Status'), value: <Badge tone={SHOWN_TONE[shown]}>{t(SHOWN_LABEL[shown])}</Badge> },
    ...(face.emailMasked ? [{ label: t('E-mail'), value: <span className="mono">{face.emailMasked}</span> }] : []),
    ...(face.sends > 0
      ? [
          {
            label: t('E-mails sent'),
            value: `${face.sends}${face.sentAt ? ` · ${t('last on {date}', { date: formatDateTime(face.sentAt) })}` : ''}`,
          },
        ]
      : []),
    { label: t('Opened'), value: face.openedAt ? formatDateTime(face.openedAt) : null },
    ...(shown === 'sent' || shown === 'opened'
      ? [{ label: t('Link expires'), value: face.expiresAt ? formatDateTime(face.expiresAt) : null }]
      : []),
    ...(recorded && face.video
      ? [
          { label: t('Recorded on'), value: face.recordedAt ? formatDateTime(face.recordedAt) : null },
          { label: t('Video'), value: `${mmss(Math.round(face.video.durationMs / 1000))} · ${formatBytes(face.video.sizeBytes)}` },
        ]
      : []),
  ];

  const showResend = mayResend && canResend(face);

  return (
    <>
      <Card as="section" aria-label={t('Face verification')} className="adm-face-card">
        <CardHeader
          title={t('Face verification')}
          subtitle={t(
            'A short video the person records with their camera: looking to one side, to the other, then smiling. Compare it with the documents. Opening the video is recorded.',
          )}
          level={2}
          actions={
            showResend ? (
              <Button
                onClick={() => {
                  setFailure(null);
                  setConfirming(true);
                }}
              >
                {t('Send a new e-mail')}
              </Button>
            ) : undefined
          }
        />
        <CardBody>
          <div className="stack stack-3">
            {failure && (
              <Banner tone="bad" title={t('The e-mail was not sent')} onDismiss={() => setFailure(null)}>
                {failure}
              </Banner>
            )}
            <KeyValues items={items} />
            {recorded && face.video && (
              <div className="stack stack-2">
                {/* No captions track: the recording has no sound (the microphone is never used), there is nothing to caption. */}
                <video
                  ref={video}
                  className="adm-face-video"
                  controls
                  playsInline
                  preload="metadata"
                  src={faceVideoUrl(accountId)}
                  aria-label={t('Face verification video')}
                  onError={() => setBroken(true)}
                />
                {broken && <p className="muted small">{t('The video could not be loaded. Reload the page, or send a new e-mail.')}</p>}
                <div className="row" role="group" aria-label={t('Jump to a movement')}>
                  {FACE_STEPS.map((step) => {
                    const s = face.video?.steps.find((x) => x.step === step);
                    return (
                      <Button key={step} size="sm" disabled={!s} onClick={() => jump(step)}>
                        {t(STEP_LABEL[step])}
                        {s && <span className="muted"> {mmss(Math.floor(s.startMs / 1000))}</span>}
                      </Button>
                    );
                  })}
                </div>
                <p className="muted small">
                  {t('The video has no sound. It is decrypted only while it plays and is kept with the application documents.')}
                </p>
              </div>
            )}
            {shown === 'expired' && (
              <p className="muted small">{t('The link expired before a video was recorded. Send a new e-mail to try again.')}</p>
            )}
          </div>
        </CardBody>
      </Card>
      <ConfirmDialog
        open={confirming}
        onClose={() => (sending ? undefined : setConfirming(false))}
        onConfirm={resend}
        loading={sending}
        title={t('Send a new e-mail?')}
        description={t(
          'The link in the earlier e-mail stops working. The new link lasts 5 minutes. Limits apply to how often an e-mail can be sent.',
        )}
        confirmLabel={t('Send e-mail')}
      />
    </>
  );
}
