/**
 * A very small syntax highlighter for the example project's files (JavaScript, HTML, CSS, JSON, .env). It only splits text into
 * tokens; the UI renders them as React text nodes inside <span>s, so nothing is ever parsed as HTML. It is intentionally simple:
 * good enough to make the code readable, not a full parser.
 */
export type Language = 'js' | 'html' | 'css' | 'json' | 'env' | 'md';
export type TokenType = 'comment' | 'string' | 'keyword' | 'number' | 'tag' | 'attr' | 'key' | 'plain';
export interface Token {
  type: TokenType;
  text: string;
}

const JS_KEYWORDS =
  'const|let|var|function|return|if|else|for|while|of|in|new|class|import|from|export|default|async|await|try|catch|finally|throw|typeof|instanceof|switch|case|break|continue|null|undefined|true|false|this';

const RULES: Partial<Record<Language, RegExp>> = {
  js: new RegExp(
    `(?<comment>//[^\\n]*|/\\*[\\s\\S]*?\\*/)|(?<string>'(?:\\\\.|[^'\\\\\\n])*'|"(?:\\\\.|[^"\\\\\\n])*"|\`(?:\\\\[\\s\\S]|[^\`\\\\])*\`)|(?<keyword>\\b(?:${JS_KEYWORDS})\\b)|(?<number>\\b\\d[\\d_]*(?:\\.\\d+)?\\b)`,
    'g',
  ),
  css: /(?<comment>\/\*[\s\S]*?\*\/)|(?<string>'[^'\n]*'|"[^"\n]*")|(?<keyword>@[a-z-]+)|(?<key>(?<=^[ \t]+)[a-z-]+(?=\s*:))|(?<number>#[0-9a-fA-F]{3,8}\b|-?\d*\.?\d+(?:px|rem|em|ms|s|%|vh|vw|dvh)?\b)/gm,
  json: /(?<key>"(?:\\.|[^"\\])*"(?=\s*:))|(?<string>"(?:\\.|[^"\\])*")|(?<keyword>\btrue\b|\bfalse\b|\bnull\b)|(?<number>-?\b\d+(?:\.\d+)?\b)/g,
};

function run(code: string, re: RegExp): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of code.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: 'plain', text: code.slice(last, at) });
    const type = (Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0] ?? 'plain') as TokenType;
    out.push({ type, text: m[0] });
    last = at + m[0].length;
  }
  if (last < code.length) out.push({ type: 'plain', text: code.slice(last) });
  return out;
}

function html(code: string): Token[] {
  const out: Token[] = [];
  for (const part of code.split(/(<!--[\s\S]*?-->|<[^>]*>)/)) {
    if (!part) continue;
    if (part.startsWith('<!--')) out.push({ type: 'comment', text: part });
    else if (part.startsWith('<') && part.endsWith('>')) {
      for (const t of run(part, /(?<tag><\/?[A-Za-z!][\w-]*|\/?>)|(?<string>"[^"]*"|'[^']*')|(?<attr>[\w:-]+(?==))/g)) out.push(t);
    } else out.push({ type: 'plain', text: part });
  }
  return out;
}

function env(code: string): Token[] {
  return code.split(/(\n)/).flatMap<Token>((line) => {
    if (line.trimStart().startsWith('#')) return [{ type: 'comment', text: line }];
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(=)(.*)$/.exec(line);
    return m
      ? [
          { type: 'key', text: m[1]! },
          { type: 'plain', text: '=' },
          { type: 'string', text: m[3]! },
        ]
      : [{ type: 'plain', text: line }];
  });
}

export function tokenize(code: string, language: Language): Token[] {
  if (language === 'html') return html(code);
  if (language === 'env') return env(code);
  const re = RULES[language];
  return re ? run(code, re) : [{ type: 'plain', text: code }];
}
