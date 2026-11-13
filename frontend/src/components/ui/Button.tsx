import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface Common {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  iconOnly?: boolean;
}

export const buttonClass = ({ variant = 'secondary', size = 'md', block, iconOnly }: Common = {}, extra?: string) =>
  ['btn', variant !== 'secondary' && `btn-${variant}`, size !== 'md' && `btn-${size}`, block && 'btn-block', iconOnly && 'btn-icon', extra]
    .filter(Boolean)
    .join(' ');

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, Common {
  /** Shows a spinner, sets aria-busy and ignores clicks (prevents double submits). Width does not jump. */
  loading?: boolean;
  /** Optional text announced while loading, e.g. "Signing in…" (visually hidden). */
  loadingLabel?: string;
  leftIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, block, iconOnly, loading, loadingLabel, leftIcon, className, children, disabled, type = 'button', onClick, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass({ variant, size, block, iconOnly }, className)}
      disabled={disabled}
      aria-busy={loading || undefined}
      onClick={(e) => {
        if (loading) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {loading && <Spinner />}
      <span className="btn-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        {leftIcon}
        {children}
      </span>
      {loading && loadingLabel && <span className="sr-only">{loadingLabel}</span>}
    </button>
  );
});

/** A react-router <Link> that looks like a Button. */
export function LinkButton({ variant, size, block, iconOnly, className, ...rest }: LinkProps & Common) {
  return <Link className={buttonClass({ variant, size, block, iconOnly }, className)} {...rest} />;
}
