import { useRef, useState } from 'react';
import { FACE_STEPS, type AdminFaceDto, type FaceStep } from '@cashew/shared';
import { Button } from '../../components/ui';
import { mmss } from '../../lib/format';
import { msg, t } from '../../i18n';
import { faceVideoUrl } from './api';

/** The words on the buttons that jump to a movement. The step names are API values: they are not shown as they are. */
const STEP_LABEL: Record<FaceStep, string> = { left: msg('Left'), right: msg('Right'), smile: msg('Smile') };

/**
 * The recording of a face verification and the buttons that jump to each movement (left, right, smile). The video is played from the staff endpoint (same
 * origin, cookie), decrypted only while it streams; each view is audited. Shared by the application's card (ADR-0031) and the re-verification's (ADR-0036).
 */
export function FaceVideo({ accountId, video: info }: { accountId: string; video: NonNullable<AdminFaceDto['video']> }) {
  const video = useRef<HTMLVideoElement>(null);
  const [broken, setBroken] = useState(false);
  const jump = (step: FaceStep) => {
    const el = video.current;
    const s = info.steps.find((x) => x.step === step);
    if (!el || !s) return;
    el.currentTime = s.startMs / 1000;
    // Autoplay is allowed here (a click by the reviewer); a refusal must not break the page.
    void Promise.resolve(el.play()).catch(() => undefined);
  };
  return (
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
      <div className="row wrap" role="group" aria-label={t('Jump to a movement')}>
        {FACE_STEPS.map((step) => {
          const s = info.steps.find((x) => x.step === step);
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
  );
}
