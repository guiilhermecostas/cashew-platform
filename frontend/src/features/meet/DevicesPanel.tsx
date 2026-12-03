import { useEffect, useId, useState, type ChangeEvent } from 'react';
import { Button, Field } from '../../components/ui';
import { t } from '../../i18n';
import type { MeetingController, MeetingSnapshot } from './controller';
import { canChooseOutput, playTestTone, type DeviceInfo } from './devices';
import { MicMeter } from './MicMeter';

/** The name of a device; browsers hide the names until a device was allowed once, so there is a plain "Microphone 2" to fall back on. */
const nameOf = (d: DeviceInfo, n: number, kind: 'mic' | 'speaker' | 'camera') =>
  d.label || (kind === 'mic' ? t('Microphone {n}', { n }) : kind === 'speaker' ? t('Speaker {n}', { n }) : t('Camera {n}', { n }));

function DeviceSelect({
  label,
  list,
  kind,
  value,
  onPick,
  disabled,
}: {
  label: string;
  list: DeviceInfo[];
  kind: 'mic' | 'speaker' | 'camera';
  value: string | null;
  onPick: (id: string | null) => void;
  disabled?: boolean;
}) {
  const shown = value && list.some((d) => d.id === value) ? value : '';
  return (
    <Field label={label}>
      {(p) => (
        <select
          {...p}
          className="control"
          value={shown}
          disabled={disabled}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => onPick(e.target.value || null)}
        >
          <option value="">{t('Same as the system')}</option>
          {list.map((d, i) => (
            <option key={d.id} value={d.id}>
              {nameOf(d, i + 1, kind)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/**
 * Which microphone, speaker and camera to use, switchable during the call (a microphone of the computer with the sound in a Bluetooth headset, say). The pick
 * is remembered in this browser. The speaker can only be chosen where the browser allows a page to do it; elsewhere the sound follows the system, and the
 * page says so.
 */
export function DevicesPanel({ snap, meeting }: { snap: MeetingSnapshot; meeting: MeetingController }) {
  const { devices, choice } = snap;
  const [toneFailed, setToneFailed] = useState(false);
  const outputId = useId();
  const mayChooseOutput = canChooseOutput();

  useEffect(() => {
    void meeting.refreshDevices();
    const md = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    const again = () => void meeting.refreshDevices();
    md?.addEventListener?.('devicechange', again);
    return () => md?.removeEventListener?.('devicechange', again);
  }, [meeting]);

  return (
    <div className="meet-devices stack">
      <DeviceSelect
        label={t('Microphone')}
        kind="mic"
        list={devices.audioInputs}
        value={choice.audioInput}
        disabled={snap.myLocks.includes('audio')}
        onPick={(id) => void meeting.chooseMicrophone(id)}
      />
      <MicMeter stream={snap.micStream} live={snap.mic} />
      {mayChooseOutput ? (
        <>
          <DeviceSelect
            label={t('Speaker')}
            kind="speaker"
            list={devices.audioOutputs}
            value={choice.audioOutput}
            onPick={(id) => {
              setToneFailed(false);
              meeting.chooseSpeaker(id);
            }}
          />
          <div className="row wrap">
            <Button
              size="sm"
              onClick={() => void playTestTone(choice.audioOutput).then((ok) => setToneFailed(!ok))}
              aria-describedby={toneFailed ? outputId : undefined}
            >
              {t('Test the speaker')}
            </Button>
            {toneFailed && (
              <span id={outputId} className="small meet-meter-hint" role="status">
                {t('The sound could not be played on this speaker.')}
              </span>
            )}
          </div>
        </>
      ) : (
        <p className="muted small">
          {t('This browser plays the call on the speaker the system uses. Change it in the system’s sound settings.')}
        </p>
      )}
      <DeviceSelect
        label={t('Camera')}
        kind="camera"
        list={devices.videoInputs}
        value={choice.videoInput}
        disabled={snap.myLocks.includes('video')}
        onPick={(id) => void meeting.chooseCamera(id)}
      />
    </div>
  );
}
