import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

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
  toast: (t: ToastInput) => void;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (t: ToastInput) => {
      const id = ++seq.current;
      setItems((l) => [...l.slice(-3), { ...t, id }]);
      const d = t.duration ?? (t.tone === 'bad' ? 8000 : 5000);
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
          .filter((t) => t.tone !== 'bad')
          .map((t) => (
            <ToastView key={t.id} t={t} onClose={dismiss} />
          ))}
      </div>
      <div className="toasts" style={{ bottom: 'auto', top: 16 }} aria-live="assertive" aria-atomic="false">
        {items
          .filter((t) => t.tone === 'bad')
          .map((t) => (
            <ToastView key={t.id} t={t} onClose={dismiss} />
          ))}
      </div>
    </Ctx.Provider>
  );
}

function ToastView({ t, onClose }: { t: ToastItem; onClose: (id: number) => void }) {
  return (
    <div className={`toast${t.tone && t.tone !== 'neutral' ? ` toast-${t.tone}` : ''}`}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="toast-title">{t.title}</div>
        {t.description && <div className="toast-desc">{t.description}</div>}
      </div>
      <button type="button" aria-label="Dismiss notification" onClick={() => onClose(t.id)}>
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
