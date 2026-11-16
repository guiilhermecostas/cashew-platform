import { Link } from 'react-router-dom';
import { t } from '../i18n';

/** Logo + "Cash.ew" wordmark with the orange dot. `to` makes it a link. */
export function Brand({ to, size = 28 }: { to?: string; size?: number }) {
  const inner = (
    <>
      <img src="/logo.png" width={size} height={size} alt="" />
      <span className="brand-word">
        Cash<i>.</i>ew
      </span>
    </>
  );
  return to ? (
    <Link to={to} className="brand" aria-label={t('Cash.ew home')}>
      {inner}
    </Link>
  ) : (
    <span className="brand">{inner}</span>
  );
}
