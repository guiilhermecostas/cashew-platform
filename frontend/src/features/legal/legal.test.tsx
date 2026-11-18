import { configure, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRIVACY_VERSION, TERMS_VERSION } from '@cashew/shared';
import { mockApi, renderApp, session, unauthorized } from '../../test/helpers';
import { COMPANY } from './company';
import { PRIVACY } from './content/privacy';
import { TERMS } from './content/terms';
import { formatVersion } from './format';
import type { LegalDoc } from './types';

// The pages are lazy-loaded: the first import can be slow on a busy machine.
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const DOCS: Array<[string, LegalDoc, string]> = [
  ['/terms', TERMS, TERMS_VERSION],
  ['/privacy', PRIVACY, PRIVACY_VERSION],
];

describe.each(DOCS)('legal page %s', (path, doc, version) => {
  it('renders every section, a TOC anchor for each, and "Last updated"', async () => {
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : undefined));
    renderApp(path);
    expect(await screen.findByRole('heading', { level: 1, name: doc.title })).toBeInTheDocument();
    expect(screen.getByText(/Last updated:/)).toHaveTextContent(formatVersion(version));
    const toc = within(screen.getByRole('navigation', { name: 'Table of contents' }));
    doc.sections.forEach((s, i) => {
      expect(
        screen.getByRole('heading', { level: 2, name: new RegExp(`${i + 1}\\. ${s.title.replace(/[()]/g, '.')}`) }),
      ).toBeInTheDocument();
      expect(document.getElementById(s.id)).toBeInTheDocument();
      expect(toc.getByRole('link', { name: new RegExp(s.title.replace(/[()]/g, '.')) })).toHaveAttribute('href', `#${s.id}`);
    });
    expect(screen.getAllByRole('button', { name: /Copy link to section/ })).toHaveLength(doc.sections.length);
  });

  it('is reachable signed in too, and the logo links home', async () => {
    mockApi((url) => (url === '/api/auth/session' ? { body: session() } : undefined));
    const { router } = renderApp(path);
    await screen.findByRole('heading', { level: 1, name: doc.title });
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getByRole('link', { name: 'Cash.ew home' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('is complete, uses the single company file and never names a card processor', () => {
    const text = JSON.stringify(doc);
    expect(text).toContain(COMPANY.supportEmail);
    expect(text).not.toMatch(/lorem|ipsum|\bdraft\b|TODO/i);
    expect(text).not.toMatch(
      /stripe|adyen|paypal|braintree|worldpay|checkout\.com|square|klarna|authorize\.net|\bpi_|payment[\s_-]?intent/i,
    );
    expect(doc.sections.every((s) => s.blocks.length > 0)).toBe(true);
    expect(new Set(doc.sections.map((s) => s.id)).size).toBe(doc.sections.length);
  });
});

describe('legal content structure', () => {
  it('has the required Terms sections (18) and Privacy sections (13)', () => {
    expect(TERMS.sections).toHaveLength(18);
    expect(PRIVACY.sections).toHaveLength(13);
    expect(TERMS.sections[16]!.blocks.map((b) => JSON.stringify(b)).join()).toContain(COMPANY.governingLaw);
  });
  it('the Privacy Policy explains the face verification video: what, why, who sees it, how long, and that no automatic matching is used', () => {
    const text = JSON.stringify(PRIVACY.sections.find((s) => s.id === 'face-verification')!.blocks);
    expect(text).toMatch(/e-mail that person a link that works for 5 minutes/);
    expect(text).toMatch(/never the microphone/);
    expect(text).toMatch(/member of our staff/);
    expect(text).toMatch(/do not use any automatic facial recognition/);
    expect(text).toMatch(/consent/);
    expect(text).toMatch(/kept with the other identity-verification records/);
    expect(text).not.toMatch(/SMS/);
    expect(JSON.stringify(PRIVACY.sections.find((s) => s.id === 'data-we-collect')!.blocks)).toMatch(/video of your face/);
    expect(PRIVACY_VERSION).toBe('2026-11-18');
  });
  it('the Terms oblige merchants to state the real product in the API description, and say what happens otherwise', () => {
    const text = JSON.stringify(TERMS.sections.find((s) => s.id === 'payments')!.blocks).replace(/\\"/g, '"'); // JSON escapes the quotes
    expect(text).toContain('"description" field of the API');
    expect(text).toMatch(/does not match what is really sold/);
    expect(text).toMatch(/retain the amounts/);
    expect(text).toMatch(/refund the affected payments to your customers/);
    const prohibited = JSON.stringify(TERMS.sections.find((s) => s.id === 'acceptable-use')!.blocks);
    expect(prohibited).toContain('a product or service other than the one you really sell');
  });
  it('the version has a date part and an optional same-day revision, and a new text means a new version', () => {
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}(\.\d+)?$/);
    expect(TERMS_VERSION).not.toBe('2026-11-16'); // the text changed after that version was published
  });
  it('formats the version date', () => {
    expect(formatVersion('2026-11-12')).toBe('12 November 2026');
    expect(formatVersion('2026-11-16.2')).toBe('16 November 2026'); // a same-day revision keeps the date
  });
});

describe('legal links', () => {
  it('the sign-in/sign-up footer links to both pages', async () => {
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : undefined));
    renderApp('/login');
    const nav = within(await screen.findByRole('navigation', { name: 'Legal' }));
    expect(nav.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(nav.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
  });
});
