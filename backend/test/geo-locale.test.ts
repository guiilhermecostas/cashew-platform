import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GeoLocaleResponseSchema, localeForCountry, normaliseCountry } from '@cashew/shared';
import { loadEnv } from '../src/config/env.js';
import { visitorLocale } from '../src/modules/geo/locale.js';
import { isPublicApiPath, policyOf } from '../src/plugins/team-access.js';
import { makeApp, type TestCtx } from './helpers.js';

const BR = '200.160.2.3';
const ABROAD = '8.8.8.8';
const LOCAL = '127.0.0.1';
const none = {};

describe('the rule: Brazil → Portuguese, any other country → English, no country → nothing', () => {
  it.each([
    ['BR', 'pt-BR'],
    ['br', 'pt-BR'],
    [' Br ', 'pt-BR'],
    ['PT', 'en'], // Portugal speaks Portuguese, but the rule is by country: English until the person chooses
    ['US', 'en'],
    ['DE', 'en'],
    ['AR', 'en'],
    ['XX', null], // the platform's "unknown"
    ['T1', null], // Tor
    ['', null],
    ['BRA', null],
    ['B', null],
    ['1R', null],
    ['B R', null],
    [null, null],
    [undefined, null],
    [55, null],
    [['BR'], null],
  ])('%j → %s', (country, locale) => expect(localeForCountry(country)).toBe(locale));

  it('normalises a country the same way everywhere', () => {
    expect(normaliseCountry(' br ')).toBe('BR');
    expect(normaliseCountry('XX')).toBeNull();
  });

  it('the answer has exactly one field and only the two languages (or null)', () => {
    for (const locale of ['en', 'pt-BR', null]) expect(GeoLocaleResponseSchema.safeParse({ locale }).success).toBe(true);
    for (const bad of [
      { locale: 'fr' },
      { locale: 'pt-PT' },
      {},
      { locale: 'en', country: 'BR' },
      { locale: 'en', ip: '1.2.3.4' },
      null,
      'en',
    ])
      expect(GeoLocaleResponseSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe('deciding for a request', () => {
  it("uses the platform's country header first, then the address table", () => {
    expect(visitorLocale({ headers: { 'cf-ipcountry': 'BR' }, ip: ABROAD, countryHeader: 'cf-ipcountry' })).toEqual({
      locale: 'pt-BR',
      source: 'header',
    });
    expect(visitorLocale({ headers: { 'cf-ipcountry': 'FR' }, ip: BR, countryHeader: 'cf-ipcountry' })).toEqual({
      locale: 'en',
      source: 'header',
    });
    expect(visitorLocale({ headers: { 'cf-ipcountry': ['br', 'us'] }, ip: ABROAD, countryHeader: 'cf-ipcountry' })).toEqual({
      locale: 'pt-BR',
      source: 'header',
    });
  });

  it('a header that tells nothing is ignored: the address table decides', () => {
    for (const value of ['XX', 'T1', '', 'BRA', '1', undefined]) {
      expect(visitorLocale({ headers: { 'cf-ipcountry': value }, ip: BR, countryHeader: 'cf-ipcountry' }), String(value)).toEqual({
        locale: 'pt-BR',
        source: 'table',
      });
    }
  });

  it('with no header trusted, only the address counts, however the visitor dresses the request', () => {
    expect(visitorLocale({ headers: { 'cf-ipcountry': 'BR' }, ip: ABROAD, countryHeader: null })).toEqual({
      locale: 'en',
      source: 'table',
    });
    expect(visitorLocale({ headers: none, ip: BR, countryHeader: null })).toEqual({ locale: 'pt-BR', source: 'table' });
    expect(visitorLocale({ headers: none, ip: '2001:1280::1', countryHeader: null })).toEqual({ locale: 'pt-BR', source: 'table' });
    expect(visitorLocale({ headers: none, ip: '::ffff:200.160.2.3', countryHeader: null })).toEqual({ locale: 'pt-BR', source: 'table' });
  });

  it('an address that says nothing (local, private, not an address) says nothing: null', () => {
    for (const ip of [LOCAL, '::1', '192.168.1.20', '10.0.0.9', '', 'garbage'])
      expect(visitorLocale({ headers: none, ip, countryHeader: 'cf-ipcountry' }), ip).toEqual({ locale: null, source: 'none' });
  });
});

describe('GEO_COUNTRY_HEADER', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/x',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
  };
  const env = (over: Record<string, string> = {}) => loadEnv({ ...base, NODE_ENV: 'development', ...over } as NodeJS.ProcessEnv);
  it('is cf-ipcountry unless set, any header name when set (lower-cased), and off to ignore every header', () => {
    expect(env().geoCountryHeader).toBe('cf-ipcountry');
    expect(env({ GEO_COUNTRY_HEADER: 'X-Visitor-Country' }).geoCountryHeader).toBe('x-visitor-country');
    expect(env({ GEO_COUNTRY_HEADER: 'off' }).geoCountryHeader).toBeNull();
    expect(env({ GEO_COUNTRY_HEADER: 'OFF' }).geoCountryHeader).toBeNull();
    expect(env({ GEO_COUNTRY_HEADER: '' }).geoCountryHeader).toBe('cf-ipcountry'); // empty = not set, like every other setting
  });
  it('refuses a value that is not a header name, without echoing it', () => {
    for (const bad of ['a b', 'x:y', 'x'.repeat(41), 'a\nb', 'hé']) {
      expect(() => env({ GEO_COUNTRY_HEADER: bad }), bad).toThrow(/GEO_COUNTRY_HEADER/);
    }
    try {
      env({ GEO_COUNTRY_HEADER: 'bad value' });
    } catch (e) {
      expect(String(e)).not.toContain('bad value');
    }
  });
});

describe('GET /api/geo/locale', () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await makeApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  const get = (remoteAddress: string, headers: Record<string, string> = {}) =>
    t.app.inject({ method: 'GET', url: '/api/geo/locale', remoteAddress, headers });

  it('is public, and the route table says so', () => {
    expect(isPublicApiPath('/api/geo/locale')).toBe(true);
    expect(policyOf('GET', '/api/geo/locale')).toEqual({ policy: 'self', how: 'public' });
  });

  it('answers Portuguese for a Brazilian address and English for any other, with the one field and nothing about the visitor', async () => {
    const br = await get(BR);
    expect(br.statusCode).toBe(200);
    expect(br.json()).toEqual({ locale: 'pt-BR' });
    const abroad = await get(ABROAD);
    expect(abroad.json()).toEqual({ locale: 'en' });
    for (const r of [br, abroad]) {
      expect(GeoLocaleResponseSchema.safeParse(r.json()).success).toBe(true);
      expect(r.body).not.toMatch(/\d+\.\d+\.\d+\.\d+/); // no address in the answer
      expect(r.headers['content-type']).toMatch(/application\/json/);
      expect(r.headers['cache-control']).toBe('no-store'); // an answer about THIS visitor is never shared
      expect(r.headers['set-cookie']).toBeUndefined(); // no cookie, no session
    }
  });

  it('answers null for a connection that says nothing (a local or private address)', async () => {
    expect((await get(LOCAL)).json()).toEqual({ locale: null });
    expect((await get('192.168.0.7')).json()).toEqual({ locale: null });
  });

  it("uses the platform's country header when it carries a real country, and the address when it does not", async () => {
    expect((await get(ABROAD, { 'cf-ipcountry': 'BR' })).json()).toEqual({ locale: 'pt-BR' });
    expect((await get(BR, { 'cf-ipcountry': 'DE' })).json()).toEqual({ locale: 'en' });
    expect((await get(BR, { 'cf-ipcountry': 'XX' })).json()).toEqual({ locale: 'pt-BR' });
    expect((await get(ABROAD, { 'cf-ipcountry': '<script>' })).json()).toEqual({ locale: 'en' });
  });

  it('accepts no body, no query and no other method', async () => {
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/geo/locale', remoteAddress: BR, headers: { origin: 'http://localhost:5173' } }))
        .statusCode,
    ).toBeGreaterThanOrEqual(400);
    expect((await t.app.inject({ method: 'GET', url: '/api/geo/other', remoteAddress: BR })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/api/geo/locale?ip=8.8.8.8', remoteAddress: BR })).json()).toEqual({
      locale: 'pt-BR',
    }); // a query cannot pick the answer
  });
});

describe('behind one trusted proxy (TRUST_PROXY=1)', () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await makeApp({ TRUST_PROXY: '1' });
  });
  afterAll(async () => {
    await t.app.close();
  });
  const via = (forwarded: string) =>
    t.app.inject({ method: 'GET', url: '/api/geo/locale', remoteAddress: '10.0.0.1', headers: { 'x-forwarded-for': forwarded } });

  it('uses the client address the proxy reports, and believes only the last hop: a visitor cannot make themselves Brazilian by writing the header', async () => {
    expect((await via(BR)).json()).toEqual({ locale: 'pt-BR' });
    expect((await via(ABROAD)).json()).toEqual({ locale: 'en' });
    expect((await via(`${BR}, ${ABROAD}`)).json()).toEqual({ locale: 'en' }); // the client wrote BR first; the proxy appended the real address
    expect((await via(`${ABROAD}, ${BR}`)).json()).toEqual({ locale: 'pt-BR' });
  });
});
