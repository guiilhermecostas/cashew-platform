import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LANGS, buildDocTree, buildPanel, renderAll, type Req } from './content';
import { Highlighted, highlightLang, tokenize, type HighlightLang } from './highlight';

const join = (code: string, lang: HighlightLang) =>
  tokenize(code, lang)
    .map((t) => t.text)
    .join('');
const kinds = (code: string, lang: HighlightLang) => tokenize(code, lang).filter((t) => t.kind);

describe('syntax highlighter (safe by construction)', () => {
  it('never loses or adds a character: the tokens always join back to the input, for every sample of every topic', () => {
    const BASE = 'http://localhost';
    let checked = 0;
    for (const t of buildDocTree(BASE).flatMap((g) => g.topics)) {
      const panel = buildPanel(t.blocks, BASE);
      for (const e of panel.requests) {
        if (e.kind === 'request')
          for (const l of LANGS) {
            if (e.sample[l]) expect(join(e.sample[l]!, highlightLang(l)), `${t.id} ${l}`).toBe(e.sample[l]);
            checked++;
          }
        else {
          expect(join(e.code, highlightLang(e.language)), `${t.id} ${e.caption}`).toBe(e.code);
          checked++;
        }
      }
      for (const e of panel.responses) {
        expect(join(e.code, 'json'), `${t.id} ${e.caption}`).toBe(e.code);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('renders text only: markup in the code stays visible text, never an element', () => {
    const evil = `{"a": "<img src=x onerror=alert(1)>", "b": "<script>alert(1)</script>"}`;
    const { container } = render(<Highlighted code={evil} lang="json" />);
    expect(container.querySelector('img, script')).toBeNull();
    expect(container.textContent).toBe(evil);
    expect([...container.querySelectorAll('*')].every((el) => el.tagName === 'SPAN')).toBe(true);
  });

  it('colours JSON keys, strings, numbers and literals', () => {
    const t = kinds('{ "amount": 2500, "ok": true, "note": "hi", "x": null }', 'json');
    expect(t.filter((x) => x.kind === 'key').map((x) => x.text)).toEqual(['"amount"', '"ok"', '"note"', '"x"']);
    expect(t.filter((x) => x.kind === 'str').map((x) => x.text)).toEqual(['"hi"']);
    expect(t.filter((x) => x.kind === 'num').map((x) => x.text)).toEqual(['2500']);
    expect(t.filter((x) => x.kind === 'kw').map((x) => x.text)).toEqual(['true', 'null']);
  });

  it('knows cURL: the command and its flags, quoted bodies (also over several lines) and comments', () => {
    const code = `# a note\ncurl -X POST "http://x/v1" \\\n  -H "A: b" \\\n  -d '{\n  "a": 1\n}'`;
    const t = kinds(code, 'curl');
    expect(t.find((x) => x.kind === 'com')!.text).toBe('# a note');
    expect(t.filter((x) => x.kind === 'flag').map((x) => x.text)).toEqual(['-X', '-H', '-d']);
    expect(t.some((x) => x.kind === 'kw' && x.text === 'curl')).toBe(true);
    expect(t.some((x) => x.kind === 'str' && x.text.startsWith("'{") && x.text.includes('"a": 1'))).toBe(true);
  });

  it('does not mistake a hyphen inside a word, a URL or a number for a flag; "#" is a comment only where the language says so', () => {
    expect(kinds('payment-sessions order-1042', 'curl').filter((x) => x.kind === 'flag')).toEqual([]);
    expect(
      kinds('const a = "#not a comment"; // a comment', 'node')
        .filter((x) => x.kind === 'com')
        .map((x) => x.text),
    ).toEqual(['// a comment']);
    expect(
      kinds('x = 1  # note', 'python')
        .filter((x) => x.kind === 'com')
        .map((x) => x.text),
    ).toEqual(['# note']);
  });

  it('is fast and safe on unusual input: empty text, one long line, an unterminated string', () => {
    expect(tokenize('', 'json')).toEqual([]);
    const long = '"' + 'a'.repeat(200_000);
    const started = Date.now();
    expect(join(long, 'json')).toBe(long);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(join("it's `open", 'node')).toBe("it's `open");
  });

  it('maps a code block language hint to a highlighter language', () => {
    expect(highlightLang('bash')).toBe('sh');
    expect(highlightLang('JSON')).toBe('json');
    expect(highlightLang('js')).toBe('node');
    expect(highlightLang('node')).toBe('node');
    expect(highlightLang('curl')).toBe('curl');
    expect(highlightLang('')).toBe('text');
    expect(highlightLang('cobol')).toBe('text');
  });

  it('produces the same text as the generated request samples (what is copied is what is shown)', () => {
    const r: Req = { method: 'POST', path: '/v1/payment-sessions', body: { amount: 2500, note: "it's" } };
    for (const l of LANGS) {
      const code = renderAll(r, 'http://localhost')[l]!;
      const { container } = render(<Highlighted code={code} lang={highlightLang(l)} />);
      expect(container.textContent).toBe(code);
    }
  });
});
