#!/usr/bin/env node
// The dependency-vulnerability gate of the CI (`npm run audit:deps`).
//
// It runs `npm audit --omit=dev --json` and FAILS when a production dependency has a vulnerability of high (or critical) severity, exactly like
// `npm audit --audit-level=high`, with ONE difference: an advisory can be accepted on purpose through `.audit-allowlist.json`. Every exception names
// the advisory id (GHSA-…), the package, the reason, the mitigation and an EXPIRY DATE; an expired exception fails the gate again, so nothing is
// accepted for ever by accident. The severity level is never lowered and nothing is ignored by package name: only a specific advisory can be excused.
//
//   node scripts/audit-gate.mjs                  run npm audit and judge it
//   node scripts/audit-gate.mjs --level moderate fail from moderate up
//   node scripts/audit-gate.mjs --json-file r.json   judge a saved `npm audit --json` report (tests)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const ghsa = (url) => /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(String(url ?? ''))?.[0]?.toLowerCase() ?? null;

/** Every advisory that reaches `name` (directly or through the packages it depends on), as { id, title, severity, via }. */
function advisoriesOf(vulns, name, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const v = vulns[name];
  if (!v) return [];
  const out = [];
  for (const via of v.via ?? []) {
    if (typeof via === 'string') out.push(...advisoriesOf(vulns, via, seen));
    else out.push({ id: ghsa(via.url) ?? `npm-${via.source}`, title: via.title, severity: via.severity, package: via.name ?? name });
  }
  return out;
}

/**
 * Judges an `npm audit --json` report. Returns { failures, accepted, expired, problems }:
 *  - failures  advisories at or above `level` that no valid exception covers;
 *  - accepted  advisories covered by a valid (not expired) exception;
 *  - expired   exceptions whose date has passed (they fail the gate by themselves);
 *  - problems  malformed exceptions (no id / reason / mitigation / date).
 */
export function evaluate(report, allowlist, { level = 'high', now = new Date() } = {}) {
  const minimum = RANK[level] ?? RANK.high;
  const entries = Array.isArray(allowlist?.exceptions) ? allowlist.exceptions : [];
  const problems = [];
  const valid = new Map();
  const expired = [];
  for (const e of entries) {
    const when = Date.parse(`${e?.expires}T23:59:59Z`);
    if (!e?.id || !e?.package || !e?.reason || !e?.mitigation || Number.isNaN(when)) {
      problems.push(`exception ${JSON.stringify(e?.id ?? e)} needs id, package, reason, mitigation and an expires date (YYYY-MM-DD)`);
      continue;
    }
    if (when < now.getTime()) expired.push(e);
    else valid.set(String(e.id).toLowerCase(), e);
  }
  const vulns = report?.vulnerabilities ?? {};
  const failures = [];
  const accepted = [];
  const seenAdvisory = new Set();
  for (const [name, v] of Object.entries(vulns)) {
    if ((RANK[v.severity] ?? 0) < minimum) continue;
    for (const a of advisoriesOf(vulns, name)) {
      if ((RANK[a.severity] ?? 0) < minimum || seenAdvisory.has(`${a.id}:${a.package}`)) continue;
      seenAdvisory.add(`${a.id}:${a.package}`);
      const ex = valid.get(a.id);
      (ex && ex.package === a.package ? accepted : failures).push({ ...a, exception: ex });
    }
  }
  return { failures, accepted, expired, problems };
}

function main() {
  const argv = process.argv.slice(2);
  const arg = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const level = arg('--level') ?? 'high';
  const allowPath = arg('--allowlist') ?? join(root, '.audit-allowlist.json');
  const allowlist = existsSync(allowPath) ? JSON.parse(readFileSync(allowPath, 'utf8')) : { exceptions: [] };

  let json;
  const file = arg('--json-file');
  if (file) json = readFileSync(file, 'utf8');
  else {
    const r = spawnSync('npm', ['audit', '--omit=dev', '--json'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      shell: process.platform === 'win32',
    });
    json = r.stdout;
    if (!json?.trim()) {
      console.error(`audit:deps: npm audit produced no report (${r.stderr?.trim() || 'no output'}). Treating that as a failure.`);
      process.exit(2);
    }
  }
  const report = JSON.parse(json);
  if (report.error) {
    console.error(`audit:deps: npm audit failed: ${report.error.summary ?? report.error.code}`);
    process.exit(2);
  }
  const { failures, accepted, expired, problems } = evaluate(report, allowlist, { level });
  const line = (a) => `  ${a.id}  ${a.severity}  ${a.package}  ${a.title}`;
  if (accepted.length) {
    console.log(`audit:deps: ${accepted.length} advisory(ies) accepted by .audit-allowlist.json (time-boxed):`);
    for (const a of accepted) console.log(`${line(a)}\n    until ${a.exception.expires}: ${a.exception.mitigation}`);
  }
  for (const e of expired)
    console.error(
      `audit:deps: the exception for ${e.id} (${e.package}) EXPIRED on ${e.expires}: fix the dependency or renew it on purpose.`,
    );
  for (const p of problems) console.error(`audit:deps: ${p}`);
  if (failures.length) {
    console.error(`audit:deps: ${failures.length} unaccepted ${level}+ advisory(ies) in production dependencies:`);
    for (const a of failures) console.error(line(a));
  }
  if (failures.length || expired.length || problems.length) process.exit(1);
  console.log(`audit:deps: no unaccepted ${level}+ vulnerability in production dependencies.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
