import { useQuery } from '@tanstack/react-query';
import { PixOutStateSchema, PixPayoutTermsSchema, type PixOutSwitch } from '@cashew/shared';
import { get, post } from '../../lib/api';

export const pixOutStateKey = ['pix-out'] as const;
/** The state of PIX OUT for this account (both switches, the cool-off and the terms): anyone who sees balances may read it. */
export function usePixOutState(enabled = true) {
  return useQuery({
    enabled,
    queryKey: pixOutStateKey,
    queryFn: () => get('/api/pix-out', { schema: PixOutStateSchema }),
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });
}
/** Switching it on or off is the owner's: a fresh authenticator code (and the recent password, which the caller asks for when the server says so). */
export const switchPixOut = (body: PixOutSwitch) => post('/api/pix-out/switch', body, { schema: PixOutStateSchema });

export const pixTermsKey = ['pix-terms'] as const;
/** What a Pix withdrawal costs and allows THIS merchant right now (the preview is computed from it with `quotePixPayout`). */
export function usePixTerms(enabled = true) {
  return useQuery({
    enabled,
    queryKey: pixTermsKey,
    queryFn: () => get('/api/payouts/pix-terms', { schema: PixPayoutTermsSchema }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  });
}
