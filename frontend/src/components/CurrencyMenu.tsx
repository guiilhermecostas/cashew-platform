import type { Currency } from '@cashew/shared';
import { t } from '../i18n';
import { currencyName } from '../lib/currencies';
import { Icon, Menu, MenuItem, MenuLabel } from './ui';

/**
 * The currency switch of the dashboard, as a LIST: one button that shows the current currency and opens a menu with every currency on offer (code and name, the
 * current one ticked). Unlike a row of side-by-side buttons it does not grow with the number of currencies, and it reads the same on a phone. Built on the app's
 * `Menu` (role="menu", arrow keys, Home/End, Escape, focus returns to the button), each entry a `menuitemradio`.
 * Forms use the native `<select>` instead (`Select` in components/ui): this one is for the controls above a page.
 */
export function CurrencyMenu({
  value,
  options,
  onChange,
  align = 'left',
}: {
  value: Currency;
  /** The currencies on offer (see lib/currencies.ts), in the order to list them. */
  options: readonly Currency[];
  onChange: (currency: Currency) => void;
  align?: 'left' | 'right';
}) {
  return (
    <Menu
      label={t('Currency: {currency}', { currency: value })}
      align={align}
      triggerClassName="currency-btn"
      trigger={
        <>
          <span className="currency-code">{value}</span>
          <span className="currency-name">{currencyName(value)}</span>
          <Icon name="chevron" size={14} />
        </>
      }
    >
      <MenuLabel>{t('Currency')}</MenuLabel>
      {options.map((c) => (
        <MenuItem key={c} checked={c === value} onSelect={() => onChange(c)}>
          <span className="currency-item">
            <b>{c}</b>
            <span>{currencyName(c)}</span>
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}
