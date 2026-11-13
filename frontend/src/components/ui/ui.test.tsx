import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { Button, ConfirmDialog, Input, PasswordInput, Tabs } from '.';

describe('PasswordInput', () => {
  it('toggles visibility, keeps correct autocomplete and exposes state via aria-pressed', async () => {
    const user = userEvent.setup();
    render(<PasswordInput label="Password" autoComplete="current-password" defaultValue="hunter2hunter2" />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'current-password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('links error and hint to the control for assistive tech', () => {
    render(<PasswordInput label="Password" autoComplete="new-password" hint="12+ characters" error="Too short" />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const described = input
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described.join(' ')).toContain('12+ characters');
    expect(screen.getByRole('alert')).toHaveTextContent('Too short');
  });
});

describe('Button', () => {
  it('ignores clicks while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Input', () => {
  it('associates the label', () => {
    render(<Input label="Email" />);
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });
});

describe('Tabs', () => {
  it('moves selection with arrow keys', async () => {
    const user = userEvent.setup();
    function Demo() {
      const [v, setV] = useState('a');
      return (
        <Tabs
          label="Demo"
          value={v}
          onChange={setV}
          items={[
            { id: 'a', label: 'A', content: 'panel a' },
            { id: 'b', label: 'B', content: 'panel b' },
          ]}
        />
      );
    }
    render(<Demo />);
    screen.getByRole('tab', { name: 'A' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('panel b');
  });
});

describe('Dialog', () => {
  it('traps focus, closes on Escape and restores focus', async () => {
    const user = userEvent.setup();
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <MemoryRouter>
          <Button onClick={() => setOpen(true)}>Open</Button>
          <ConfirmDialog open={open} onClose={() => setOpen(false)} onConfirm={() => setOpen(false)} title="Delete key?" danger />
        </MemoryRouter>
      );
    }
    render(<Demo />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Delete key?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
