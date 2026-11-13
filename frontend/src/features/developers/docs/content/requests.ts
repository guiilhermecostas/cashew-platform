import { LANGS, type Lang, type Req, type Sample } from './model';

/** Placeholder only. Real secret keys must never be typed into a page or committed anywhere. */
export const KEY = 'YOUR_SECRET_KEY';

const url = (base: string, r: Req) => {
  const q = Object.entries(r.query ?? {});
  return `${base}${r.path}${q.length ? `?${q.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : ''}`;
};
const hasBody = (r: Req) => r.body !== undefined;
const headersOf = (r: Req) => ({
  Authorization: `Bearer ${KEY}`,
  ...(hasBody(r) ? { 'Content-Type': 'application/json' } : {}),
  ...(r.headers ?? {}),
});
const pretty = (v: unknown) => JSON.stringify(v, null, 2);
const indentAfterFirst = (s: string, pad: string) =>
  s
    .split('\n')
    .map((l, i) => (i === 0 ? l : pad + l))
    .join('\n');

const isIdent = (k: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k);

/** JS object literal with single quotes, like hand-written code. */
export function jsLiteral(v: unknown, pad = ''): string {
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
  if (v === null || typeof v !== 'object') return String(v);
  const inner = pad + '  ';
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => inner + jsLiteral(x, inner)).join(',\n')},\n${pad}]` : '[]';
  const e = Object.entries(v as Record<string, unknown>);
  return e.length
    ? `{\n${e.map(([k, x]) => `${inner}${isIdent(k) ? k : jsLiteral(k)}: ${jsLiteral(x, inner)}`).join(',\n')},\n${pad}}`
    : '{}';
}
/** Python dict literal (JSON strings are valid Python strings). */
export function pyLiteral(v: unknown, pad = ''): string {
  if (typeof v === 'string') return JSON.stringify(v);
  if (v === null) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v !== 'object') return String(v);
  const inner = pad + '    ';
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => inner + pyLiteral(x, inner)).join(',\n')},\n${pad}]` : '[]';
  const e = Object.entries(v as Record<string, unknown>);
  return e.length ? `{\n${e.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${pyLiteral(x, inner)}`).join(',\n')},\n${pad}}` : '{}';
}
const phpStr = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** PHP array literal. */
export function phpLiteral(v: unknown, pad = ''): string {
  if (typeof v === 'string') return phpStr(v);
  if (v === null) return 'null';
  if (typeof v !== 'object') return String(v);
  const inner = pad + '    ';
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => inner + phpLiteral(x, inner)).join(',\n')},\n${pad}]` : '[]';
  const e = Object.entries(v as Record<string, unknown>);
  return e.length ? `[\n${e.map(([k, x]) => `${inner}${phpStr(k)} => ${phpLiteral(x, inner)}`).join(',\n')},\n${pad}]` : '[]';
}
const shq = (s: string) => s.replace(/'/g, `'\\''`);
const goStr = (s: string) => (s.includes('`') ? JSON.stringify(s) : `\`${s}\``);

/** Optional first line saying which key prefix to use (builder output follows the header's Test/Live mode). */
const comment = (lang: Lang, note?: string) => {
  if (!note) return '';
  return lang === 'python' ? `# ${note}\n` : lang === 'curl' ? `# ${note}\n` : lang === 'php' ? `// ${note}\n` : `// ${note}\n`;
};

export function renderRequest(r: Req, lang: Lang, base: string, note?: string): string {
  const u = url(base, r);
  const h = headersOf(r);
  const hk = Object.entries(h);
  switch (lang) {
    case 'curl': {
      const lines = [`curl ${r.method === 'POST' ? '-X POST ' : ''}"${u}"`, ...hk.map(([k, v]) => `-H "${k}: ${v}"`)];
      if (hasBody(r)) lines.push(`-d '${shq(pretty(r.body))}'`);
      return comment(lang, note) + lines.join(' \\\n  ');
    }
    case 'node': {
      const opts = [
        ...(r.method === 'POST' ? [`  method: 'POST',`] : []),
        `  headers: {\n${hk.map(([k, v]) => `    ${isIdent(k) ? k : jsLiteral(k)}: ${jsLiteral(v)},`).join('\n')}\n  },`,
        ...(hasBody(r) ? [`  body: JSON.stringify(${indentAfterFirst(jsLiteral(r.body), '  ')}),`] : []),
      ];
      return `${comment(lang, note)}// Server-side only: never run this in a browser or ship the key in client code.
const res = await fetch(${jsLiteral(u)}, {
${opts.join('\n')}
});
const data = await res.json();
console.log(res.status, data);`;
    }
    case 'python': {
      const q = r.query ? Object.keys(r.query).length : 0;
      const target = q ? `"${base}${r.path}"` : `"${u}"`;
      const args = [
        `    ${target},`,
        `    headers=${indentAfterFirst(pyLiteral(h, '    '), '')},`,
        ...(q ? [`    params=${pyLiteral(r.query, '    ')},`] : []),
        ...(hasBody(r) ? [`    json=${pyLiteral(r.body, '    ')},`] : []),
        `    timeout=10,`,
      ];
      return `${comment(lang, note)}import requests  # server-side only: keep the key out of client code

res = requests.${r.method.toLowerCase()}(
${args.join('\n')}
)
print(res.status_code, res.json())`;
    }
    case 'php': {
      const hdr = hk.map(([k, v]) => `        ${phpStr(`${k}: ${v}`)},`).join('\n');
      return `<?php
${comment(lang, note)}// Server-side only: never expose the key to a browser.
$ch = curl_init(${phpStr(u)});
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
${r.method === 'POST' ? "    CURLOPT_CUSTOMREQUEST => 'POST',\n" : ''}    CURLOPT_HTTPHEADER => [
${hdr}
    ],
${hasBody(r) ? `    CURLOPT_POSTFIELDS => json_encode(${indentAfterFirst(phpLiteral(r.body, '    '), '')}),\n` : ''}    CURLOPT_TIMEOUT => 10,
]);
$response = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
echo $status, ' ', $response;`;
    }
    case 'go': {
      const sets = hk.map(([k, v]) => `\treq.Header.Set(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join('\n');
      const imports = ['"fmt"', '"io"', '"net/http"', ...(hasBody(r) ? ['"strings"'] : [])];
      return `package main

import (
${imports.map((i) => `\t${i}`).join('\n')}
)

${comment(lang, note)}// Server-side only: never ship the key in client code.
func main() {
${hasBody(r) ? `\tpayload := strings.NewReader(${goStr(pretty(r.body))})\n` : ''}\treq, _ := http.NewRequest(${JSON.stringify(r.method)}, ${JSON.stringify(u)}, ${hasBody(r) ? 'payload' : 'nil'})
${sets}
\tres, err := http.DefaultClient.Do(req)
\tif err != nil {
\t\tpanic(err)
\t}
\tdefer res.Body.Close()
\tbody, _ := io.ReadAll(res.Body)
\tfmt.Println(res.StatusCode, string(body))
}`;
    }
  }
}

/** The same request in every language. */
export function renderAll(r: Req, base: string, note?: string): Sample {
  const out = {} as Record<Lang, string>;
  for (const l of LANGS) out[l] = renderRequest(r, l, base, note);
  return out as Sample;
}
