import { Link, Outlet } from 'react-router-dom';
import { LEGAL_PATHS } from '@cashew/shared';
import { Brand } from '../components/Brand';
import { SkipLink } from '../components/SkipLink';
import '../features/checkout/checkout.css';

/** Minimal public shell for the hosted checkout: no sidebar, no account chrome, no navigation away from the payment. */
export function CheckoutLayout() {
  return (
    <div className="checkout-shell">
      <SkipLink />
      <main id="main" className="checkout-main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="checkout-foot">
        <span>Powered by</span>
        <Brand size={18} />
        <span aria-hidden="true">·</span>
        <Link to={LEGAL_PATHS.terms} target="_blank" rel="noopener noreferrer">
          Terms
        </Link>
        <Link to={LEGAL_PATHS.privacy} target="_blank" rel="noopener noreferrer">
          Privacy
        </Link>
      </footer>
    </div>
  );
}
