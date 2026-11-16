import { useEffect, useRef, useState } from 'react';
import { Button, Card, Icon } from '../../../components/ui';
import { rich } from '../../../i18n';
import { downloadText } from './download';
import { LLM_FILENAME, buildLlmMarkdown } from './content/llm';
import { useDocs } from './context';
import { t } from './tr';

/** "Use with AI": one self-contained Markdown document (prompt + API reference) generated from the same data as this tab. */
export function UseWithAi() {
  const { base } = useDocs();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    const text = buildLlmMarkdown(base);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        ta.remove();
      }
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card padded as="section" aria-labelledby="docs-ai-h" className="docs-ai">
      <div className="docs-ai-text">
        <h4 id="docs-ai-h">{t('Paste it into your assistant')}</h4>
        <p>
          {t(
            'Paste this into ChatGPT, Claude, Cursor, Copilot… and ask it to integrate Cash.ew payments. It is one self-contained document: instructions for the AI plus the complete API reference. It contains no secrets.',
          )}
        </p>
        <p className="muted small">
          {rich('Also available as plain text: <index>/llms.txt</index> (index) and <full>/llms-full.txt</full> (full guide).', {
            index: (c) => <a href="/llms.txt">{c}</a>,
            full: (c) => <a href="/llms-full.txt">{c}</a>,
          })}
        </p>
      </div>
      <div className="docs-ai-actions">
        <Button variant="primary" leftIcon={<Icon name={copied ? 'check' : 'copy'} size={15} />} onClick={() => void copy()}>
          {t('Copy prompt')}
        </Button>
        <Button
          leftIcon={<Icon name="download" size={15} />}
          onClick={() => downloadText(LLM_FILENAME, buildLlmMarkdown(base), 'text/markdown')}
        >
          {t('Download {file}', { file: LLM_FILENAME })}
        </Button>
        <span className="sr-only" role="status">
          {copied ? t('Prompt copied to clipboard') : ''}
        </span>
      </div>
    </Card>
  );
}
