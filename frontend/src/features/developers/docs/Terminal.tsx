import { highlightLang } from './highlight';

/**
 * Window chrome for the documentation's code samples, so they read like a terminal. Purely visual: three small dots, hidden from assistive
 * technology, and nothing here ever ends up in the text that is copied. The prompt (`$`) and the cursor are drawn by CSS (docs.css), so the
 * code inside `<pre>` stays exactly the sample and what is copied is what the reader sees.
 */
export function TerminalDots() {
  return (
    <span className="term-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/** Which samples are shell commands (cURL, bash…): they get the `$` prompt. Everything else (JSON answers, Node, Python…) is shown as plain output. */
export const isShell = (lang: string): boolean => {
  const l = highlightLang(lang);
  return l === 'curl' || l === 'sh';
};
