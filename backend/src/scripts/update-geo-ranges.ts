/**
 * Refreshes the table of IP address blocks that tells whether a visitor is in Brazil (ADR-0033, docs/geo-locale.md):
 *   npm run geo:update
 * Downloads the public "delegated statistics" file of the registry LACNIC over https, keeps the blocks listed for Brazil, checks the result and rewrites
 * backend/src/lib/geo/br-ranges.generated.ts. Needs no secrets. Run it a few times a year and commit the result: allocations change slowly.
 * Nothing is written unless every check passes.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { guessCountrySample } from '../lib/geo/self-check.js';
import { parseDelegated, renderModule } from '../lib/geo/ranges-build.js';

const REGISTRY = 'LACNIC';
const FILE = 'delegated-lacnic-latest';
const URL_OF_FILE = `https://ftp.lacnic.net/pub/stats/lacnic/${FILE}`;
const COUNTRY = 'BR';
const MAX_BYTES = 20 * 1024 * 1024;
const OUT = fileURLToPath(new URL('../lib/geo/br-ranges.generated.ts', import.meta.url));

const res = await fetch(URL_OF_FILE, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
if (!res.ok) throw new Error(`The registry answered ${res.status}`);
const text = await res.text();
if (text.length > MAX_BYTES) throw new Error('The file is larger than expected');

const built = parseDelegated(text, COUNTRY);
// Sanity: Brazil holds hundreds of millions of addresses and thousands of IPv6 prefixes. A file with far fewer is a truncated or changed file: refuse it.
const addresses = built.ipv4.reduce((n, [, count]) => n + count, 0);
if (built.ipv4.length < 2_000 || addresses < 50_000_000 || built.ipv6.length < 1_000)
  throw new Error(
    `The file looks wrong (${built.ipv4.length} IPv4 blocks, ${addresses} addresses, ${built.ipv6.length} IPv6 prefixes): nothing written`,
  );

const generatedAt = new Date().toISOString().slice(0, 10);
const source = renderModule(built, { registry: REGISTRY, file: FILE, generatedAt, country: COUNTRY });
// Sanity of the lookup itself, on the NEW table, before it replaces the old one.
const problems = guessCountrySample(built);
if (problems.length) throw new Error(`The new table fails its own checks: ${problems.join('; ')}. Nothing written.`);

writeFileSync(OUT, source, 'utf8');
console.log(
  `Wrote ${OUT}\n  serial ${built.serial}, ${built.ipv4.length} IPv4 blocks (${addresses} addresses), ${built.ipv6.length} IPv6 prefixes.`,
);
