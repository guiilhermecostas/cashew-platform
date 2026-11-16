import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';
import { Icon } from './Icon';
import { t } from '../../i18n';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

let openCount = 0;

/** Focus trap + ESC + scroll lock + focus restore, shared by Dialog and Drawer. */
function useOverlay(open: boolean, onClose: () => void, panel: RefObject<HTMLElement>) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    openCount++;
    document.body.style.overflow = 'hidden';
    const el = panel.current;
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>(FOCUSABLE) ?? el;
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const a = items[0]!,
        z = items[items.length - 1]!;
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (--openCount === 0) document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, [open, panel]);
}

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Buttons row, rendered in the sticky footer. */
  footer?: ReactNode;
  /** Close when the backdrop is clicked (default true; set false for forms with unsaved input). */
  dismissable?: boolean;
}

function OverlayBase({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  dismissable = true,
  kind,
  wide,
}: OverlayProps & { kind: 'dialog' | 'drawer'; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const tid = useId();
  useOverlay(open, onClose, panel);
  if (!open) return null;
  return createPortal(
    <div
      className={kind === 'drawer' ? 'overlay overlay-drawer' : 'overlay'}
      onMouseDown={(e) => {
        if (dismissable && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${tid}-t`}
        aria-describedby={description ? `${tid}-d` : undefined}
        tabIndex={-1}
        className={kind === 'drawer' ? 'drawer' : wide ? 'dialog dialog-lg' : 'dialog'}
      >
        <div className="dialog-head">
          <div>
            <h2 id={`${tid}-t`}>{title}</h2>
            {description && (
              <p id={`${tid}-d`} className="card-sub">
                {description}
              </p>
            )}
          </div>
          <Button variant="ghost" size="sm" iconOnly onClick={onClose} aria-label={t('Close')}>
            <Icon name="close" />
          </Button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface DialogProps extends OverlayProps {
  wide?: boolean;
}
/** Modal dialog: focus is trapped, ESC closes, focus returns to the trigger. Put `data-autofocus` on the element to focus first. */
export const Dialog = ({ wide, ...p }: DialogProps) => <OverlayBase {...p} kind="dialog" wide={wide} />;
/** Right-side panel with the same behaviour as Dialog (details views, long forms). */
export const Drawer = (p: OverlayProps) => <OverlayBase {...p} kind="drawer" />;

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}
/** Yes/no dialog. Cancel is focused first for dangerous actions. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = t('Confirm'),
  danger,
  loading,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose} data-autofocus={danger ? '' : undefined}>
            {t('Cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={() => void onConfirm()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description && <p className="muted">{description}</p>}
    </Dialog>
  );
}
