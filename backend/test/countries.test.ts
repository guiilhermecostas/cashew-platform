import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BLOCKED_COUNTRIES, COUNTRIES, COUNTRY_CODES } from '@cashew/shared';
import { KYC_BUSINESS, makeApp, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('countries we onboard', () => {
  it('is every ISO country except the sanctioned ones, sorted by name, with unique two-letter codes', () => {
    expect(COUNTRY_CODES.length).toBe(245);
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    for (const c of COUNTRY_CODES) expect(c).toMatch(/^[A-Z]{2}$/);
    for (const blocked of BLOCKED_COUNTRIES) expect(COUNTRY_CODES).not.toContain(blocked);
    const names = COUNTRY_CODES.map((c) => COUNTRIES[c].toLowerCase());
    expect(names).toEqual([...names].sort());
    // The countries the business already serves, plus Brazil, which the verification must accept.
    for (const c of ['BR', 'US', 'DE', 'PT', 'FR', 'GB', 'JP', 'IN', 'NG', 'AE']) expect(COUNTRIES).toHaveProperty(c);
    expect(COUNTRIES.BR).toBe('Brazil');
  });

  it('step 1 of the verification accepts Brazil and other countries, and refuses sanctioned or unknown ones', async () => {
    const u = await signedUp(t);
    for (const country of ['BR', 'JP', 'NG', 'US']) {
      const r = await u.c.put('/api/kyc/business', { ...KYC_BUSINESS, country });
      expect(r.status, country).toBe(200);
    }
    expect((await u.c.get('/api/kyc')).body.country).toBe('US');
    await u.c.put('/api/kyc/business', { ...KYC_BUSINESS, country: 'BR' });
    expect((await u.c.get('/api/kyc')).body.country).toBe('BR');
    for (const country of ['KP', 'IR', 'SY', 'CU', 'XX', 'br', '', 'Brazil']) {
      const r = await u.c.put('/api/kyc/business', { ...KYC_BUSINESS, country });
      expect(r.status, `country ${JSON.stringify(country)}`).toBe(400);
    }
    // a refused attempt leaves the last good value in place
    expect((await u.c.get('/api/kyc')).body.country).toBe('BR');
  });
});
