import type { ReactNode } from 'react';
import { Icon, Tooltip, type IconName } from '../../../components/ui';

/** A round toggle of the call bar. `on` = the thing is working (microphone live, camera on, screen shared); the label says what a click does. */
export function ControlButton({
  icon,
  label,
  on,
  active,
  calm,
  danger,
  disabled,
  onClick,
  children,
}: {
  icon: IconName;
  label: string;
  /** Pressed state for toggles (announced as such). */
  on?: boolean;
  /** Highlighted (the screen is being shared) rather than "off". */
  active?: boolean;
  /** Not a problem when it is off (sharing the screen): no warning colour, only the pressed state for assistive technology. */
  calm?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <Tooltip content={label} placement="top">
      <button
        type="button"
        className="meet-ctl"
        data-off={(on === false && !calm) || undefined}
        data-active={active || undefined}
        data-danger={danger || undefined}
        aria-pressed={on === undefined ? undefined : on}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon name={icon} size={20} />
        {children}
      </button>
    </Tooltip>
  );
}
