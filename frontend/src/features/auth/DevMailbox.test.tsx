import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, unauthorized } from '../../test/helpers';
import { findCode } from './codeInput';

afterEach(() => vi.unstubAllGlobals());

const mail = {
  id: 'm1',
  to: 'ada@example.com',
  subject: 'Your Cash.ew verification code',
  text: 'Your code is 123456. It expires in 10 minutes.',
  html: '<h1>Code</h1><script>alert(1)</script>',
  links: [],
  createdAt: '2026-11-12T10:00:00.000Z',
};

describe('dev mailbox', () => {
  it('renders the HTML in a fully sandboxed iframe and highlights the code', async () => {
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : url === '/api/dev/mailbox' ? { body: { data: [mail] } } : undefined));
    renderApp('/dev/mailbox');
    const frame = await screen.findByTitle(/E-mail preview: Your Cash\.ew verification code/);
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('sandbox', ''); // no scripts, no same-origin, no popups
    expect(frame).toHaveAttribute('srcdoc', mail.html);
    expect(screen.getByTestId('mail-code')).toHaveTextContent('123456');
    expect(screen.getByRole('button', { name: /Copy verification code 123456/ })).toBeInTheDocument();
  });

  it('toggles to the plain text view', async () => {
    const user = userEvent.setup();
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : url === '/api/dev/mailbox' ? { body: { data: [mail] } } : undefined));
    renderApp('/dev/mailbox');
    await user.click(await screen.findByRole('radio', { name: 'Text and links' }));
    expect(screen.queryByTitle(/E-mail preview/)).not.toBeInTheDocument();
    expect(within(document.querySelector('pre')!).getByText(/Your code is 123456/)).toBeInTheDocument();
  });

  it('findCode only matches standalone 6-digit runs', () => {
    expect(findCode('code 654321 here')).toBe('654321');
    expect(findCode('order 1234567')).toBeNull();
    expect(findCode('no digits')).toBeNull();
  });
});
