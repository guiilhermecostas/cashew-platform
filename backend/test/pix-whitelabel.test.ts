import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The payment partner behind Pix is never named: not in the code, the messages, the logs, the audit fields, the documentation merchants read or the
 * screens. The only exception is the one file that holds the partner's host (it must be written somewhere to call it). Test files are not scanned: they
 * are where the name is built from pieces to assert that it never shows up. The name is built here from pieces so that this file does not contain it itself.
 */
const NAME = new RegExp(['man', 'go', 'fy'].join(''), 'i');
const ROOT = join(__dirname, '..', '..');
const ALLOWED = new Set([join('backend', 'src', 'modules', 'gateway', 'pix', 'partner.ts')].map((p) => p.split(sep).join('/')));
const TEXT = /\.(ts|tsx|js|mjs|json|html|css|md|txt|sql)$/;
const IS_TEST = /(?:\.test\.[tj]sx?|\.fixture\.[tj]sx?)$/;

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', 'coverage', '.git', 'uploads'].includes(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* files(p);
    else if (TEXT.test(name) && !IS_TEST.test(name)) yield p;
  }
}

describe("the Pix partner's name", () => {
  it('appears nowhere in the code, the messages, the screens or the public files, except the file that holds its host', () => {
    const offenders: string[] = [];
    for (const area of ['backend/src', 'shared/src', 'frontend/src', 'frontend/public']) {
      for (const f of files(join(ROOT, area))) {
        const rel = relative(ROOT, f).split(sep).join('/');
        if (ALLOWED.has(rel)) continue;
        if (NAME.test(readFileSync(f, 'utf8'))) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the one allowed file holds the host once and nothing else of the name', () => {
    const src = readFileSync(join(ROOT, 'backend/src/modules/gateway/pix/partner.ts'), 'utf8');
    expect(src.match(new RegExp(NAME.source, 'gi'))).toHaveLength(1);
  });
});
