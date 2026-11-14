/**
 * Version skew between an open tab and the server. A tab keeps running the code it loaded until it is reloaded, so after an update it talks to a
 * NEWER server. Every API response carries `x-build-id` (the commit that is running); when it differs from the build this page was made from, the
 * app asks the person to reload (see StaleBuildNotice) instead of failing in confusing ways. Both ids are `dev` locally: nothing is ever flagged.
 */
declare const __BUILD_ID__: string | undefined;
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' && __BUILD_ID__ ? __BUILD_ID__ : 'dev';

let stale = false;
const listeners = new Set<() => void>();

/** Called with the `x-build-id` of every API response. */
export function noteServerBuild(serverId: string | null): void {
  if (stale || !serverId || serverId === 'dev' || BUILD_ID === 'dev' || serverId === BUILD_ID) return;
  stale = true;
  for (const l of listeners) l();
}
export const isStaleBuild = (): boolean => stale;
export function subscribeStaleBuild(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
/** Test helper. */
export function resetStaleBuild(): void {
  stale = false;
}
