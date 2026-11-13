import { usePersistentState } from '../../lib/hooks';

export const MASK = '••••';

/** "Hide amounts" UI preference for the dashboard (localStorage only; harmless). */
export function useHideAmounts(): [boolean, () => void] {
  const [v, set] = usePersistentState<'0' | '1'>('cw.hideAmounts', '0', ['0', '1']);
  return [v === '1', () => set(v === '1' ? '0' : '1')];
}
