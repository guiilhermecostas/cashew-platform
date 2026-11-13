#!/usr/bin/env node
// Prints fresh values for the two permanent secrets: ENCRYPTION_KEY (32 random bytes, base64) and PASSWORD_PEPPER (48 random bytes, base64url).
//
//   npm run secrets:generate                 prints them to the terminal (nothing is written anywhere)
//   npm run secrets:generate -- --out FILE   also writes them to FILE (mode 600, refuses to overwrite an existing file)
//
// Paste the two lines into Render (Environment) ONCE and keep a copy in your password manager. Never regenerate them for a service that
// already has users: a new ENCRYPTION_KEY makes encrypted data unreadable, a new PASSWORD_PEPPER invalidates every password.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: npm run secrets:generate [-- --out FILE]');
  process.exit(0);
}
const lines = [`ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`, `PASSWORD_PEPPER=${randomBytes(48).toString('base64url')}`];

if (outIdx !== -1) {
  const file = args[outIdx + 1];
  if (!file) {
    console.error('--out needs a file name');
    process.exit(2);
  }
  const target = resolve(file);
  if (existsSync(target)) {
    console.error(`${target} already exists: not overwriting it.`);
    process.exit(1);
  }
  writeFileSync(target, `${lines.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  console.error(`Written to ${target} (mode 600). Keep it out of git and delete it once the values are stored safely.`);
} else {
  console.error('Copy these two lines into Render > Environment (and your password manager). They are shown only here and are not saved.');
  console.error('Generate them ONCE per environment: changing them later breaks encrypted data / every password.\n');
  console.log(lines.join('\n'));
}
