import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';

/** How long a microphone that is on may stay silent before the person is told (a quiet room is not silence: the least noise moves the bar). */
const SILENT_AFTER_MS = 4000;

/**
 * The level of the person's own microphone, so they can SEE that it works before anyone has to say they cannot be heard. It only measures: the sound is
 * read into a meter and goes nowhere else (never to a speaker, never over the network). A microphone that is on and stays silent is said out loud, because
 * the most common reason for "they cannot hear me" is the wrong microphone being chosen.
 */
export function MicMeter({ stream, live }: { stream: MediaStream | null; live: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const [silent, setSilent] = useState(false);

  useEffect(() => {
    setSilent(false);
    const Ctx =
      typeof window === 'undefined'
        ? undefined
        : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    if (!stream || !Ctx || (stream.getAudioTracks?.().length ?? 0) === 0) return;
    let ctx: AudioContext;
    try {
      ctx = new Ctx();
    } catch {
      return;
    }
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser); // not connected to the destination: nothing is ever played
    void ctx.resume().catch(() => undefined);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    let quietSince = performance.now();
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      const level = liveRef.current ? Math.min(1, peak / 48) : 0;
      if (bar.current) bar.current.style.transform = `scaleX(${level})`;
      const now = performance.now();
      if (!liveRef.current || peak > 2) {
        quietSince = now;
        setSilent(false);
      } else if (now - quietSince > SILENT_AFTER_MS) setSilent(true);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void ctx.close().catch(() => undefined);
    };
  }, [stream]);

  return (
    <div className="stack stack-1">
      <div className="meet-meter" data-live={live || undefined} aria-hidden="true">
        <div ref={bar} className="meet-meter-bar" />
      </div>
      {silent && (
        <p className="small meet-meter-hint" role="status">
          {t('No sound is coming from this microphone. Speak, or pick another microphone above.')}
        </p>
      )}
    </div>
  );
}
