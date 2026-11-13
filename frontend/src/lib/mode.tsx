import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import type { Mode } from '@cashew/shared';
import { usePersistentState } from './hooks';
import { useSession } from './session';

interface ModeValue {
  mode: Mode;
  setMode: (m: Mode) => void;
  liveEnabled: boolean;
}
const Ctx = createContext<ModeValue | null>(null);
const KEY = 'cw.mode';

/** Test/Live preference (UI only — persisted in localStorage). Live is forced off until the account is approved. */
export function ModeProvider({ children }: { children: ReactNode }) {
  const { account } = useSession();
  const [stored, setStored] = usePersistentState<Mode>(KEY, 'test', ['test', 'live']);
  const liveEnabled = !!account?.liveEnabled;
  const setMode = useCallback(
    (m: Mode) => {
      if (m === 'test' || liveEnabled) setStored(m);
    },
    [liveEnabled, setStored],
  );
  const value = useMemo(
    () => ({ mode: (stored === 'live' && liveEnabled ? 'live' : 'test') as Mode, setMode, liveEnabled }),
    [stored, liveEnabled, setMode],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** `const { mode } = useMode()` — pass `mode` to API calls that are mode-scoped. */
export function useMode(): ModeValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useMode must be used inside <ModeProvider>');
  return v;
}
