import { describe, expect, it } from 'vitest';
import { parseCampaignMarkup, renderCampaignBodyHtml, renderCampaignBodyText, safeHttpsUrl, CAMPAIGN_BODY_MAX } from '@cashew/shared';
import { unsubscribeToken, userOfUnsubscribeToken } from '../src/modules/campaigns/tokens.js';
import { makeApp } from './helpers.js';

const html = (src: string, v = {}) => renderCampaignBodyHtml(parseCampaignMarkup(src).blocks, v);

describe('campaign markup: what it understands', () => {
  it('paragraphs, emphasis, links, bullets, one button and the first-name variable', () => {
    const src =
      'Hi {{first_name}},\n\nThis is **bold** and *italic* with a [link](https://cash.ew/docs).\n\n- one\n- two\n\n[[button: Open Cash.ew | https://cash.ew/home]]';
    const { blocks, errors } = parseCampaignMarkup(src);
    expect(errors).toEqual([]);
    expect(blocks.map((b) => b.t)).toEqual(['p', 'p', 'ul', 'cta']);
    const out = html(src, { firstName: 'Ana' });
    expect(out).toContain('Hi Ana,');
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('<em>italic</em>');
    expect(out).toContain('href="https://cash.ew/docs"');
    expect(out).toContain('<li style="margin:0 0 6px;">one</li>');
    expect(out).toContain('Open Cash.ew</a>');
    expect(renderCampaignBodyText(blocks, { firstName: 'Ana' })).toContain('Open Cash.ew: https://cash.ew/home');
    expect(html('Hello {{first_name}}')).toContain('Hello there'); // no name known
  });

  it('is empty-safe and bounded', () => {
    expect(parseCampaignMarkup('').errors).toEqual(['The message is empty.']);
    expect(parseCampaignMarkup('x'.repeat(CAMPAIGN_BODY_MAX + 1)).errors[0]).toMatch(/longer than/);
  });
});

describe('campaign markup: nothing the author types becomes HTML', () => {
  const attacks = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '"><svg onload=alert(1)>',
    "'; DROP TABLE users; --",
    '<a href="javascript:alert(1)">x</a>',
    '&lt;b&gt; &amp; entities',
    '‮evil‬ bidi and \u0000 null',
  ];
  it('escapes every one of them in paragraphs, bullets and emphasis', () => {
    for (const a of attacks) {
      for (const src of [a, `- ${a}`, `**${a}**`, `*${a}*`, `[${a}](https://example.com/x)`]) {
        const out = html(src);
        expect(out, src).not.toMatch(/<script|<img|<svg|<a href="javascript/i);
        expect(out.replace(/<\/?(p|ul|li|strong|em|a|br)\b[^>]*>/g, '')).not.toMatch(/[<>]/); // no tag other than ours survives
      }
    }
  });

  it('accepts only https links with a real host and no credentials, and says so for anything else', () => {
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD4=',
      'http://example.com',
      'ftp://example.com',
      '//example.com',
      'https://user:pass@example.com',
      'https://localhost',
      'https://exa mple.com',
      'https://example.com/"onmouseover="x',
      'https://example.com/<x>',
      'https://' + 'a'.repeat(600) + '.com',
      '',
    ]) {
      expect(safeHttpsUrl(bad), bad).toBeNull();
      const r = parseCampaignMarkup(`[click](${bad})`);
      if (bad.length && bad.length <= 600 && !bad.includes(')') && !bad.includes('\n')) expect(r.errors.length, bad).toBeGreaterThan(0);
      expect(renderCampaignBodyHtml(r.blocks)).not.toMatch(/<a /); // never rendered as a link
    }
    expect(safeHttpsUrl('https://cash.ew/a?b=1&c=2#d')).toBe('https://cash.ew/a?b=1&c=2#d');
    // an ampersand in a URL is escaped in the attribute
    expect(html('[x](https://cash.ew/a?b=1&c=2)')).toContain('href="https://cash.ew/a?b=1&amp;c=2"');
  });

  it('allows one button, https only', () => {
    expect(parseCampaignMarkup('[[button: A | https://cash.ew/a]]\n\n[[button: B | https://cash.ew/b]]').errors).toContain(
      'Use only one button per message.',
    );
    expect(parseCampaignMarkup('[[button: A | http://cash.ew/a]]').errors[0]).toMatch(/https/);
    expect(parseCampaignMarkup('[[button: <b>A</b> | https://cash.ew/a]]').errors).toEqual([]);
    expect(html('[[button: <b>A</b> | https://cash.ew/a]]')).toContain('&lt;b&gt;A&lt;/b&gt;');
  });

  it('survives hostile and huge input without hanging', () => {
    const t0 = Date.now();
    for (const src of [
      '*'.repeat(8000),
      '['.repeat(4000),
      '**'.repeat(3000),
      '[a](' + 'b'.repeat(7000),
      '- '.repeat(3000),
      '\n'.repeat(8000),
      '{{first_name}}'.repeat(500),
    ]) {
      parseCampaignMarkup(src);
    }
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('unsubscribe tokens', () => {
  it('verify for the user they were made for, and for nobody else once touched', async () => {
    const t = await makeApp();
    try {
      const uid = 'usr_' + 'A'.repeat(22);
      const token = unsubscribeToken(t.env, uid);
      expect(userOfUnsubscribeToken(t.env, token)).toBe(uid);
      const [id, sig] = token.split('.');
      expect(userOfUnsubscribeToken(t.env, `${'usr_' + 'B'.repeat(22)}.${sig}`)).toBeNull(); // another user, same signature
      expect(userOfUnsubscribeToken(t.env, `${id}.${sig!.slice(0, -1)}${sig!.endsWith('A') ? 'B' : 'A'}`)).toBeNull(); // edited signature
      for (const junk of ['', 'x', `${id}.`, `.${sig}`, `${id}.${sig}.extra`, 'usr_x.' + sig, `${id}.${'A'.repeat(22)}`])
        expect(userOfUnsubscribeToken(t.env, junk), junk).toBeNull();
      const other = { ...t.env, PASSWORD_PEPPER: 'another-secret-another-secret-another-secret-1234' };
      expect(userOfUnsubscribeToken(other, token)).toBeNull(); // signed with a different secret
    } finally {
      await t.app.close();
    }
  });
});
