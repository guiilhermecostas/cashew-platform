/**
 * A table of labels whose every READ is translated now (getters), for the tables that other pages import and that must not be fixed in the language
 * that was active when the module loaded: `LABELS[key]` always answers in the language of the screen.
 */
export function lazyLabels<K extends string>(fns: Record<K, () => string>): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const k of Object.keys(fns) as K[]) Object.defineProperty(out, k, { get: fns[k], enumerable: true });
  return out;
}
