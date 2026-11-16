import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { PageSpinner } from '../components/ui';

/**
 * Pages that load on demand, and how they are fetched ahead of time (docs/performance.md).
 *
 * - Every page except the dashboard and the sign-in screens is its OWN chunk, so the first screen downloads only what it shows.
 * - `prefetchRoute(path)` starts the download of a page's chunk BEFORE the click (sidebar hover / focus / touch, and once when the browser is idle, for
 *   the small pages), so
 *   the transition itself does not wait for the network. It only fetches code (never data, never credentials) and is silent when it fails: the real
 *   navigation then retries and shows the normal error screen.
 * - `LazyFallback` shows nothing for 150 ms and only then a spinner: a chunk that arrives quickly never flashes a spinner.
 */
type Loader = () => Promise<{ default: ComponentType }>;

const named =
  <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K): Loader =>
  () =>
    load().then((m) => ({ default: m[name] }));

/** One loader per heavy page. The same function backs `lazy()` and the prefetch, so a prefetched chunk is reused, never downloaded twice. */
export const loaders = {
  payments: named(() => import('../features/payments/PaymentsPage'), 'PaymentsPage'),
  chargebacks: named(() => import('../features/chargebacks/ChargebacksPage'), 'ChargebacksPage'),
  balances: named(() => import('../features/balances/BalancesPage'), 'BalancesPage'),
  developers: named(() => import('../features/developers/DevelopersPage'), 'DevelopersPage'),
  onboarding: named(() => import('../features/onboarding/OnboardingPage'), 'OnboardingPage'),
  settings: named(() => import('../features/settings/SettingsPage'), 'SettingsPage'),
  kpi: named(() => import('../features/kpi/KpiPage'), 'KpiPage'),
} as const satisfies Record<string, Loader>;
export type RouteKey = keyof typeof loaders;

export const PaymentsPage = lazy(loaders.payments);
export const ChargebacksPage = lazy(loaders.chargebacks);
export const BalancesPage = lazy(loaders.balances);
export const DevelopersPage = lazy(loaders.developers);
export const OnboardingPage = lazy(loaders.onboarding);
export const SettingsPage = lazy(loaders.settings);
export const KpiPage = lazy(loaders.kpi);

const PATH_TO_ROUTE: Array<[string, RouteKey]> = [
  ['/payments', 'payments'],
  ['/chargebacks', 'chargebacks'],
  ['/balances', 'balances'],
  ['/developers', 'developers'],
  ['/onboarding', 'onboarding'],
  ['/settings', 'settings'],
  ['/kpi', 'kpi'],
];
export const routeKeyOf = (path: string): RouteKey | null =>
  PATH_TO_ROUTE.find(([p]) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`))?.[1] ?? null;

const started = new Set<RouteKey>();
/** Test helper: forget which chunks were already requested. */
export const resetPrefetchState = (): void => started.clear();
/** Starts downloading the chunk of the page behind `path`. Idempotent; never throws; does nothing on data-saver / 2G connections. */
export function prefetchRoute(path: string): void {
  const key = routeKeyOf(path);
  if (!key || started.has(key) || !canPrefetch()) return;
  started.add(key);
  loaders[key]().catch(() => started.delete(key)); // a failed download may be tried again by the next hover
}

function canPrefetch(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !(c?.saveData || (c?.effectiveType && /(^|-)2g$/.test(c.effectiveType)));
}

/** Runs `fn` when the browser has nothing better to do (never before the first screen is usable). Returns a cancel function. */
export function whenIdle(fn: () => void, timeout = 3000): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (h: number) => void;
  };
  if (w.requestIdleCallback) {
    const h = w.requestIdleCallback(fn, { timeout });
    return () => w.cancelIdleCallback?.(h);
  }
  const t = setTimeout(fn, 1200);
  return () => clearTimeout(t);
}

/** After the first screen: warm the small pages people open most (about 30 kB in all). The heavy ones (the API documentation) wait for a hover. */
export function prefetchLikelyRoutes(): () => void {
  return whenIdle(() => {
    for (const path of ['/payments', '/balances', '/settings', '/kpi']) prefetchRoute(path);
  });
}

export const FALLBACK_DELAY_MS = 150;

/** Nothing for the first 150 ms (a fast chunk never flashes a spinner), then the spinner. The reserved height keeps the layout still. */
export function LazyFallback() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), FALLBACK_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  return show ? <PageSpinner /> : <div style={{ minHeight: 240 }} aria-hidden="true" />;
}

export const lazyPage = (node: JSX.Element) => <Suspense fallback={<LazyFallback />}>{node}</Suspense>;
