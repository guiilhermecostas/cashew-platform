import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FACE_STEPS, type FaceState } from '@cashew/shared';
import { Button } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { t } from '../../i18n';
import { FACE_INSTRUCTION } from '../face/texts';
import { kycKey, resendFaceEmail } from './api';
import { secondsUntil, type FaceView } from './faceState';

/** What the person will be asked to do on the page, in order. Plain list: the words are the point. */
export function FaceSteps() {
  return (
    <ol className="face-steps">
      {FACE_STEPS.map((s) => (
        <li key={s}>{t(FACE_INSTRUCTION[s])}</li>
      ))}
    </ol>
  );
}

/** "Send again": one e-mail per request, never before the server's cooldown. Refreshes the verification state when it is done, whatever the outcome. */
export function useFaceResend() {
  const qc = useQueryClient();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resend, pending] = useSubmit(async () => {
    setSent(false);
    setError(null);
    try {
      await resendFaceEmail();
      setSent(true);
    } catch (e) {
      setError(isApiError(e) ? e.message : t('Could not send the e-mail. Please try again.'));
    }
    await qc.invalidateQueries({ queryKey: kycKey });
  });
  return { resend, pending, sent, error };
}

export function ResendButton({
  face,
  view,
  now,
  pending,
  onClick,
  variant = 'secondary',
  size = 'md',
}: {
  face: FaceState;
  view: FaceView;
  now: number;
  pending: boolean;
  onClick: () => void;
  variant?: 'primary' | 'secondary';
  size?: 'sm' | 'md';
}) {
  const wait = secondsUntil(face.resendAvailableAt, now);
  return (
    <Button variant={variant} size={size} onClick={onClick} loading={pending} disabled={wait > 0}>
      {wait > 0 ? t('Send again in {seconds}s', { seconds: wait }) : view === 'none' ? t('Send the e-mail') : t('Send the e-mail again')}
    </Button>
  );
}

export function ResendNote({ sent, error }: { sent: boolean; error: string | null }) {
  return (
    <>
      {sent && !error && (
        <p className="muted small" role="status">
          {t('A new e-mail is on its way. The previous link no longer works.')}
        </p>
      )}
      {error && (
        <p className="face-error small" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
