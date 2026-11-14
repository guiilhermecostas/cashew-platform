import { Fragment, type ReactNode } from 'react';

/**
 * A tiny, safe syntax highlighter for the documentation's code panel. It only SPLITS text into tokens; every token is rendered as a React
 * text node inside a <span> (never as HTML), and joining the tokens always gives back exactly the input, so what is copied is what is shown.
 * It is deliberately small (comments, strings, JSON keys, numbers, a few keywords, cURL flags): readable colours, not a parser.
 */
export type TokenKind = 'com' | 'str' | 'key' | 'num' | 'kw' | 'flag';
export interface Token {
  text: string;
  kind: TokenKind | null;
}

export type HighlightLang = 'curl' | 'node' | 'python' | 'php' | 'go' | 'json' | 'sh' | 'text';

const WORDS: Record<HighlightLang, string> = {
  curl: 'curl',
  sh: 'curl|echo|export|if|then|fi|do|done|for|while|set|exit|cat|jq',
  node: 'const|let|var|await|async|function|return|import|from|new|if|else|true|false|null|undefined|console',
  python: 'import|from|def|return|if|else|elif|for|in|while|with|as|print|True|False|None',
  php: 'function|foreach|as|echo|return|new|if|else|true|false|null',
  go: 'package|import|func|var|return|defer|if|else|for|range|nil|true|false|panic',
  json: 'true|false|null',
  text: '(?!)',
};
/** `#` starts a comment in these languages; `//` in the others. JSON has none. */
const HASH_COMMENT = new Set<HighlightLang>(['curl', 'sh', 'python', 'php']);

const cache = new Map<HighlightLang, RegExp>();
function matcher(lang: HighlightLang): RegExp {
  let re = cache.get(lang);
  if (!re) {
    const comment =
      lang === 'json' || lang === 'text' ? '(?!)' : `${HASH_COMMENT.has(lang) ? '#[^\\n]*|' : ''}\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/`;
    // In shell snippets a single-quoted string may span lines (`-d '{ … }'`); elsewhere strings end at the line.
    const single = lang === 'curl' || lang === 'sh' ? "'[^']*'" : "'(?:\\\\.|[^'\\\\\\n])*'";
    const str = `"(?:\\\\.|[^"\\\\\\n])*"|${single}|\`(?:\\\\.|[^\`\\\\])*\``;
    re = new RegExp(
      `(?<com>${comment})|(?<str>${str})|(?<flag>-{1,2}[A-Za-z][\\w-]*)|(?<num>-?\\b\\d+(?:\\.\\d+)?\\b)|(?<kw>\\b(?:${WORDS[lang]})\\b)`,
      'g',
    );
    cache.set(lang, re);
  }
  re.lastIndex = 0;
  return re;
}

export function tokenize(code: string, lang: HighlightLang): Token[] {
  const out: Token[] = [];
  const push = (text: string, kind: TokenKind | null) => {
    if (!text) return;
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  const re = matcher(lang);
  let at = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    const g = m.groups!;
    let kind: TokenKind | null = g.com ? 'com' : g.str ? 'str' : g.flag ? 'flag' : g.num ? 'num' : 'kw';
    if (kind === 'flag' && !(lang === 'curl' || lang === 'sh')) kind = null; // "-x" is only a flag in shell snippets
    if (kind === 'flag') {
      const prev = code[m.index - 1];
      if (prev !== undefined && !/\s/.test(prev)) kind = null; // "a-b" is not a flag
    }
    if (kind === 'str' && /^\s*:/.test(code.slice(re.lastIndex, re.lastIndex + 12)) && m[0].startsWith('"')) kind = 'key';
    push(code.slice(at, m.index), null);
    push(m[0], kind);
    at = re.lastIndex;
    if (m[0].length === 0) re.lastIndex++;
  }
  push(code.slice(at), null);
  return out;
}

/** The text of `code` as coloured spans. `lang` follows the examples' language ids. */
export function Highlighted({ code, lang }: { code: string; lang: HighlightLang }): ReactNode {
  const shell = lang === 'curl' || lang === 'sh';
  const tokens = tokenize(code, lang);
  return tokens.map((t, i) => {
    if (!t.kind) return <Fragment key={i}>{t.text}</Fragment>;
    // The command word at the start of a line (`curl`) carries the terminal prompt, which the stylesheet draws before it: decoration only.
    const prev = tokens[i - 1]?.text;
    const command = shell && t.kind === 'kw' && t.text === 'curl' && (prev === undefined || prev.endsWith('\n'));
    return (
      <span key={i} className={command ? 'tk-kw tk-cmd' : `tk-${t.kind}`}>
        {t.text}
      </span>
    );
  });
}

/** Maps the documentation's language ids (and a code block's `language` hint) to the highlighter's. */
export function highlightLang(l: string): HighlightLang {
  const x = l.toLowerCase();
  if (x === 'curl' || x === 'bash' || x === 'shell' || x === 'sh') return x === 'curl' ? 'curl' : 'sh';
  if (x === 'node' || x === 'js' || x === 'javascript' || x === 'ts') return 'node';
  if (x === 'python' || x === 'php' || x === 'go' || x === 'json') return x;
  return 'text';
}
