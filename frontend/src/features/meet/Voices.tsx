import { useEffect, useRef, useState } from 'react';
import { Banner, Button } from '../../components/ui';
import { t } from '../../i18n';
import type { Participant } from './controller';
import { applyOutput } from './devices';

/**
 * The others' voices. Their pictures are silent elements (and so is your own): this is the one place sound is played, on the speaker the person chose.
 * A browser may refuse to play sound before the person has touched the page; that is said out loud, with a button, instead of the call being silent.
 */
export function Voices({ participants, sinkId }: { participants: Participant[]; sinkId: string | null }) {
  const [blocked, setBlocked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return (
    <>
      <div hidden aria-hidden="true">
        {participants.map((p) => (
          <Voice key={p.peerId} stream={p.stream} sinkId={sinkId} attempt={attempt} onBlocked={() => setBlocked(true)} />
        ))}
      </div>
      {blocked && (
        <Banner tone="warn" title={t('Sound is blocked')}>
          <div className="row wrap">
            <span>{t('Your browser is not playing the others’ voices yet.')}</span>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setBlocked(false);
                setAttempt((n) => n + 1);
              }}
            >
              {t('Turn on sound')}
            </Button>
          </div>
        </Banner>
      )}
    </>
  );
}

function Voice({
  stream,
  sinkId,
  attempt,
  onBlocked,
}: {
  stream: MediaStream | null;
  sinkId: string | null;
  attempt: number;
  onBlocked: () => void;
}) {
  const el = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const a = el.current;
    if (!a) return;
    if (a.srcObject !== stream) a.srcObject = stream;
    if (!stream || typeof a.play !== 'function') return;
    // `autoPlay` is a request; `play()` tells whether the browser agreed.
    void Promise.resolve(a.play()).catch((e: unknown) => {
      if ((e as { name?: string } | null)?.name === 'NotAllowedError') onBlocked();
    });
  }, [stream, attempt, onBlocked]);
  useEffect(() => {
    void applyOutput(el.current, sinkId);
  }, [sinkId, stream]);
  return <audio ref={el} autoPlay />;
}
