import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Highlight, highlightRanges } from './highlight';

const marked = (text: string, q: string) => {
  const { container } = render(<Highlight text={text} query={q} />);
  return [...container.querySelectorAll('mark')].map((m) => m.textContent);
};

describe('highlightRanges', () => {
  it('finds every word, ignoring case and accents, and merges overlaps', () => {
    expect(highlightRanges('Maria Garcia', ['maria'])).toEqual([[0, 5]]);
    expect(highlightRanges('Café do João', ['cafe', 'JOAO'])).toEqual([
      [0, 4],
      [8, 12],
    ]);
    expect(highlightRanges('García', ['garcia'])).toEqual([[0, 6]]);
    expect(highlightRanges('abcabc', ['bc', 'abca'])).toEqual([[0, 6]]);
    expect(highlightRanges('banana', ['an'])).toEqual([[1, 5]]);
  });
  it('maps positions back to the original text when folding changes lengths', () => {
    const s = 'xéy é'; // "e" + combining acute, then a precomposed é
    expect(highlightRanges(s, ['e']).map(([a, b]) => s.slice(a, b))).toEqual(['é', 'é']);
    expect(highlightRanges('a💳b', ['b'])).toEqual([[3, 4]]);
  });
  it('returns nothing for empty text or words', () => {
    expect(highlightRanges('', ['a'])).toEqual([]);
    expect(highlightRanges('abc', [])).toEqual([]);
    expect(highlightRanges('abc', [''])).toEqual([]);
    expect(highlightRanges('abc', ['zzz'])).toEqual([]);
  });
});

describe('<Highlight>', () => {
  it('wraps matches in <mark> and keeps the text intact', () => {
    const { container } = render(<Highlight text="Maria Garcia" query="garcia maria" />);
    expect(container.textContent).toBe('Maria Garcia');
    expect(marked('Order #1028', '#1028')).toEqual(['#1028']);
  });
  it('renders plain text when there is no search', () => {
    const { container } = render(<Highlight text="Order #1028" />);
    expect(container.querySelector('mark')).toBeNull();
    expect(container.textContent).toBe('Order #1028');
  });
  it('is text only: markup in the data or in the search is shown as characters and never becomes elements', () => {
    const evil = '<img src=x onerror="window.__xss=1">';
    const { container } = render(<Highlight text={`Pay ${evil} now`} query={'<img src=x onerror="window.__xss=1">'} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toBe(`Pay ${evil} now`);
    for (const m of container.querySelectorAll('mark')) expect(m.children).toHaveLength(0);
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    const { container: c2 } = render(<Highlight text={'a &amp; b &lt;b&gt;'} query={'&amp; <b>'} />);
    expect(c2.textContent).toBe('a &amp; b &lt;b&gt;'); // entities are not decoded
    expect(c2.querySelector('b')).toBeNull();
  });
});
