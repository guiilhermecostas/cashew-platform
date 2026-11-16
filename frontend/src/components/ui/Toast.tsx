import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { t } from '../../i18n';

type ToastTone = 'neutral' | 'good' | 'bad';
export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** ms; default 5000 (errors 8000). 0 = sticky. */ duration?: number;
}
interface ToastItem extends ToastInput {
  id: number;
}
interface ToastApi {
  toast: (input: ToastInput) => void;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (input: ToastInput) => {
      const id = ++seq.current;
      setItems((l) => [...l.slice(-3), { ...input, id }]);
      const d = input.duration ?? (input.tone === 'bad' ? 8000 : 5000);
      if (d > 0) setTimeout(() => dismiss(id), d);
    },
    [dismiss],
  );
  const api = useMemo(() => ({ toast }), [toast]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {/* Two persistent live regions: content changes inside them are announced. */}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {items
          .filter((x) => x.tone !== 'bad')
          .map((x) => (
            <ToastView key={x.id} item={x} onClose={dismiss} />
          ))}
      </div>
      <div className="toasts" style={{ bottom: 'auto', top: 16 }} aria-live="assertive" aria-atomic="false">
        {items
          .filter((x) => x.tone === 'bad')
          .map((x) => (
            <ToastView key={x.id} item={x} onClose={dismiss} />
          ))}
      </div>
    </Ctx.Provider>
  );
}

function ToastView({ item, onClose }: { item: ToastItem; onClose: (id: number) => void }) {
  return (
    <div className={`toast${item.tone && item.tone !== 'neutral' ? ` toast-${item.tone}` : ''}`}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="toast-title">{item.title}</div>
        {item.description && <div className="toast-desc">{item.description}</div>}
      </div>
      <button type="button" aria-label={t('Dismiss notification')} onClick={() => onClose(item.id)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** `const { toast } = useToast(); toast({ title: 'Saved', tone: 'good' })` */
export function useToast(): ToastApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useToast must be used inside <ToastProvider>');
  return v;
}
