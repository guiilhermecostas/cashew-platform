import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { MeetingController, type MeetingSnapshot, type Participant } from './controller';

/**
 * The call lives HERE, above the pages of the console (ADR-0038): moving to another section does not hang up. The provider holds one controller, hands the
 * page its snapshot, plays the others' voices (sound must not stop when the Meet page is not on screen) and lets go of everything when the console closes.
 */
const Ctx = createContext<MeetingController | null>(null);

export function MeetingProvider({ children, controller }: { children: ReactNode; controller?: MeetingController }) {
  const ref = useRef<MeetingController | null>(null);
  ref.current ??= controller ?? new MeetingController();
  const c = ref.current;
  const snap = useSyncExternalStore(c.subscribe, c.getSnapshot);

  useEffect(() => {
    const hidden = () => c.pageHidden();
    // Closing the tab while in a call: leave at once, and ask first (a stray Cmd+W would end the call).
    const warn = (e: BeforeUnloadEvent) => {
      if (c.getSnapshot().phase !== 'live') return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('pagehide', hidden);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('pagehide', hidden);
      window.removeEventListener('beforeunload', warn);
      c.dispose();
    };
  }, [c]);

  return (
    <Ctx.Provider value={c}>
      {children}
      <div hidden aria-hidden="true">
        {snap.participants.map((p) => (
          <Voice key={p.peerId} p={p} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

/** One person's voice. Their picture is a separate, silent element, so closing the page that shows it never cuts the sound. */
function Voice({ p }: { p: Participant }) {
  const el = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const a = el.current;
    if (a && a.srcObject !== p.stream) a.srcObject = p.stream;
  }, [p.stream]);
  return <audio ref={el} autoPlay />;
}

export function useMeetingController(): MeetingController {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMeetingController needs a MeetingProvider');
  return c;
}
export function useMeeting(): { snap: MeetingSnapshot; meeting: MeetingController } {
  const meeting = useMeetingController();
  return { snap: useSyncExternalStore(meeting.subscribe, meeting.getSnapshot), meeting };
}
