import type { Currency } from '@cashew/shared';
import { currenciesInUse, offeredCurrencies } from '../../lib/currencies';
import { useAccess } from '../../lib/access';
import { useMode } from '../../lib/mode';
import { useBalances } from '../balances/api';
import { useOverview } from './api';

/** The currencies a switch should offer for the current mode (see `lib/currencies.ts`). Uses the queries the dashboard already caches; what the role may not read is not requested. */
export function useOfferedCurrencies(selected?: Currency | null): Currency[] {
  const { mode } = useMode();
  const { can } = useAccess();
  const overview = useOverview(mode, 30, can('payments:read'));
  const balances = useBalances(mode, can('balances:read'));
  return offeredCurrencies(currenciesInUse({ overview: overview.data, balances: balances.data?.balances }), selected);
}
