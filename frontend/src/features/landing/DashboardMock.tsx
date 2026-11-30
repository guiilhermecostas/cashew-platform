import { t } from '../../i18n';
import { money } from '../../lib/format';
import { NavBack, NavHome, NavPay, NavWallet } from './icons';
import { LOGO_SRC } from '../../assets/brand';

/**
 * A picture of the dashboard for the landing page, drawn with HTML and SVG (no screenshot to go stale). Every number is EXAMPLE data and the page says so right
 * under it; the whole picture is hidden from assistive technology and cannot be focused. It only shows things the product really has: volume and balances
 * per currency, approved payments, Pix and card payments, refunds and the approval rate.
 */
function Line() {
  return (
    <svg viewBox="0 0 300 120" preserveAspectRatio="none" role="presentation">
      <defs>
        <linearGradient id="dm-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#f25a1d" stopOpacity="0.28" />
          <stop offset="1" stopColor="#f25a1d" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[20, 55, 90].map((y) => (
        <path key={y} d={`M0 ${y}H300`} stroke="#e7e2dc" strokeWidth="1" />
      ))}
      <path d="M0 96 40 88 80 92 120 70 160 74 200 48 240 54 300 22V120H0Z" fill="url(#dm-fill)" />
      <path
        d="M0 96 40 88 80 92 120 70 160 74 200 48 240 54 300 22"
        fill="none"
        stroke="#f25a1d"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
function Bars() {
  const h = [30, 38, 46, 40, 58, 74, 96];
  return (
    <svg viewBox="0 0 300 120" preserveAspectRatio="none" role="presentation">
      {[20, 55, 90].map((y) => (
        <path key={y} d={`M0 ${y}H300`} stroke="#e7e2dc" strokeWidth="1" />
      ))}
      {h.map((v, i) => (
        <rect key={i} x={14 + i * 41} y={120 - v} width="24" height={v} rx="4" fill={i === h.length - 1 ? '#f25a1d' : '#f9bda3'} />
      ))}
    </svg>
  );
}

export function DashboardMock() {
  return (
    <div className="dm" aria-hidden="true">
      <aside className="dm-side">
        <div className="dm-brand">
          <img src={LOGO_SRC} alt="" width="24" height="24" />
          <span>
            Cash<i>.</i>ew
          </span>
        </div>
        <div className="dm-biz">{t('Your business')}</div>
        <div className="dm-item" data-on="true">
          <NavHome /> {t('Dashboard')}
        </div>
        <div className="dm-item">
          <NavPay /> {t('Payments')}
        </div>
        <div className="dm-item">
          <NavBack /> {t('Chargebacks')}
        </div>
        <div className="dm-item">
          <NavWallet /> {t('Balances')}
        </div>
      </aside>
      <div className="dm-main">
        <div className="dm-tabs">
          <span>{t('Today')}</span>
          <span data-on="true">{t('This month')}</span>
          <span>{t('Last 30 days')}</span>
          <span>{t('Custom')}</span>
        </div>
        <div className="dm-kpis">
          <div className="dm-kpi">
            <small>{t('Approved volume')}</small>
            <strong>{money(5_972_023, 'BRL')}</strong>
            <em>▲ 5%</em>
          </div>
          <div className="dm-kpi">
            <small>{t('Available balance')}</small>
            <strong>{money(1_234_050, 'EUR')}</strong>
            <em>▲ 5%</em>
          </div>
        </div>
        <div className="dm-stats">
          <div>
            <small>{t('Approved payments')}</small>
            <b>
              128 <em>+5%</em>
            </b>
          </div>
          <div>
            <small>{t('Pix payments')}</small>
            <b>
              74 <em>+8%</em>
            </b>
          </div>
          <div>
            <small>{t('Card payments')}</small>
            <b>
              54 <em>+2%</em>
            </b>
          </div>
          <div>
            <small>{t('Refunds')}</small>
            <b>
              3 <em data-bad="true">+1</em>
            </b>
          </div>
          <div>
            <small>{t('Approval rate')}</small>
            <b>96%</b>
          </div>
        </div>
        <div className="dm-charts">
          <div className="dm-chart">
            {t('Sales per day')}
            <Line />
          </div>
          <div className="dm-chart">
            {t('Volume by month')}
            <Bars />
          </div>
        </div>
      </div>
    </div>
  );
}
