import * as React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MEET_LIMITS, type MeetJoinedDto } from '@cashew/shared';
import { ApiError } from '../../lib/api';
import { ChatPanel } from './ChatPanel';
import { MeetingController } from './controller';
import { PeoplePanel } from './PeoplePanel';
import { CODE, ID_A, ID_B, ME, chatMessage, joined, locks, rig, type PeerSpec } from './meetHarness';

/** Files in the chat, as a person sees them (ADR-0043): who gets the paperclip, what is checked before anything is sent, the card, the switch of an administrator. */
const flush = () => new Promise((r) => setTimeout(r, 0));
async function inCall(peers: PeerSpec[], over: Partial<MeetJoinedDto> = {}) {
  const r = rig(joined(peers, over));
  const c = new MeetingController(r.deps);
  c.openLobby(CODE);
  await flush();
  await c.join();
  return { c, r };
}
const ADMIN = { self: { kind: 'staff' as const, moderator: true, canUpload: true }, host: true };
const ALLOWED = { self: { kind: 'guest' as const, moderator: false, canUpload: true } };
const GUEST = { self: { kind: 'guest' as const, moderator: false, canUpload: false } };
/** The chat panel over a live controller: it re-draws with what the controller says now. */
function Chat({ c }: { c: MeetingController }) {
  const [snap, setSnap] = React.useState(c.getSnapshot());
  React.useEffect(() => c.subscribe(() => setSnap(c.getSnapshot())), [c]);
  return <ChatPanel snap={snap} meeting={c} selfId={ME} />;
}
const input = () => screen.getByTestId('meet-file-input') as HTMLInputElement;
const pick = (file: File) => userEvent.upload(input(), file, { applyAccept: false });
const pdf = (name = 'plan.pdf', size = 4) => new File([new Uint8Array(size).fill(37)], name, { type: 'application/pdf' });

describe('the paperclip', () => {
  it('is there for an administrator and for somebody an administrator allowed, and not for anybody else, nor when their chat is locked', async () => {
    const admin = await inCall([{ peerId: ID_A, name: 'Ana' }], ADMIN);
    const { unmount } = render(<Chat c={admin.c} />);
    expect(screen.getByRole('button', { name: 'Share a file' })).toBeInTheDocument();
    unmount();

    const allowed = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }], ALLOWED);
    const second = render(<Chat c={allowed.c} />);
    expect(screen.getByRole('button', { name: 'Share a file' })).toBeInTheDocument();
    second.unmount();

    const guest = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }], GUEST);
    const third = render(<Chat c={guest.c} />);
    expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('meet-file-input')).not.toBeInTheDocument();
    third.unmount();

    const locked = await inCall([{ peerId: ID_A, name: 'Ana' }], { ...ALLOWED, locks: locks({ all: ['chat'] }) });
    render(<Chat c={locked.c} />);
    expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
  });

  it('appears at once when an administrator allows the person, and goes when they stop it', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }], GUEST);
    render(<Chat c={c} />);
    expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
    act(() => r.signaling().emit({ event: 'peer_files', data: { peerId: ME, canUpload: true } }));
    expect(await screen.findByRole('button', { name: 'Share a file' })).toBeInTheDocument();
    act(() => r.signaling().emit({ event: 'peer_files', data: { peerId: ME, canUpload: false } }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument());
  });

  it('only offers the kinds the server accepts', async () => {
    const { c } = await inCall([{ peerId: ID_A, name: 'Ana' }], ADMIN);
    render(<Chat c={c} />);
    const accept = input().getAttribute('accept')!.split(',');
    expect(accept).toEqual(expect.arrayContaining(['.pdf', '.png', '.docx', '.xlsx', '.csv', '.zip', '.mp4', '.mov', '.webm', '.heic']));
    for (const never of ['.exe', '.html', '.svg', '.js', '.sh', '.jar', '.apk']) expect(accept).not.toContain(never);
  });
});

describe('sending', () => {
  it('sends a good file through the controller, with progress while it goes', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], ADMIN);
    let finish: () => void = () => undefined;
    r.api.shareFile.mockImplementationOnce(
      (_id: string, _f: File, on?: (n: number) => void) => new Promise<void>((res) => ((finish = res), on?.(0.4))),
    );
    render(<Chat c={c} />);
    const file = pdf('Quarterly plan.pdf');
    await pick(file);
    expect(await screen.findByText('Sending the file… 40%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share a file' })).toBeDisabled(); // one at a time
    finish();
    await waitFor(() => expect(screen.queryByText(/Sending the file/)).not.toBeInTheDocument());
    expect(r.api.shareFile).toHaveBeenCalledWith(ME, file, expect.any(Function));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('checks the kind, the size and an empty file on the page first, says why, and sends nothing', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], ADMIN);
    render(<Chat c={c} />);
    await pick(pdf('setup.exe'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This kind of file cannot be shared here');
    await pick(pdf('empty.pdf', 0));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is empty.');
    const big = new File([new Uint8Array(1)], 'big.pdf');
    Object.defineProperty(big, 'size', { value: MEET_LIMITS.fileMaxBytes + 1 });
    await pick(big);
    expect(await screen.findByRole('alert')).toHaveTextContent(`The file is larger than ${MEET_LIMITS.fileMaxBytes / 1024 / 1024} MB.`);
    expect(r.api.shareFile).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and lets the person try another file", async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], ADMIN);
    r.api.shareFile.mockRejectedValueOnce(new ApiError(415, 'file_rejected', 'The content of this file is not what its name says.'));
    render(<Chat c={c} />);
    await pick(pdf('photo.pdf'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The content of this file is not what its name says.');
    await pick(pdf('plan.pdf'));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(r.api.shareFile).toHaveBeenCalledTimes(2);
  });
});

describe('a shared file in the chat', () => {
  const FILE = { id: 'f'.repeat(32), name: 'Quarterly <b>plan</b>.pdf', size: 1_572_864 };

  it('is a card with its name (as text, never markup), its size and a Download button; it is NOT a link', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    render(<Chat c={c} />);
    act(() => r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 3, text: '', file: FILE }) } }));
    const name = await screen.findByText('Quarterly <b>plan</b>.pdf');
    expect(name.innerHTML).not.toContain('<b>'); // escaped by React
    expect(document.querySelector('.meet-chat-log b')?.textContent).toBe('Ana'); // the only bold thing is the sender
    expect(screen.getByText('1.5 MB')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Quarterly <b>plan</b>.pdf' })).toBeInTheDocument();
    expect(document.querySelector('.meet-chat-log a')).toBeNull();
  });

  it('downloads through the controller, and says why when it could not', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    render(<Chat c={c} />);
    act(() => r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 3, text: '', file: FILE }) } }));
    await userEvent.click(await screen.findByRole('button', { name: /^Download / }));
    expect(r.api.downloadFile).toHaveBeenCalledWith(ME, { id: FILE.id, name: FILE.name });
    r.api.downloadFile.mockRejectedValueOnce(new ApiError(404, 'not_found', 'This file does not exist or the meeting has ended.'));
    await userEvent.click(screen.getByRole('button', { name: /^Download / }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This file does not exist or the meeting has ended.');
  });

  it('a plain text message still shows only its text', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    render(<Chat c={c} />);
    act(() => r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 4, text: 'just words' }) } }));
    expect(await screen.findByText('just words')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument();
  });
});

describe('the switch of an administrator', () => {
  function People({ c }: { c: MeetingController }) {
    const [snap, setSnap] = React.useState(c.getSnapshot());
    React.useEffect(() => c.subscribe(() => setSnap(c.getSnapshot())), [c]);
    return <PeoplePanel snap={snap} meeting={c} name="Me" />;
  }

  it('lets an administrator allow and stop each person who is not an administrator, and shows the state', async () => {
    const { c, r } = await inCall(
      [
        { peerId: ID_A, name: 'Ana' },
        { peerId: ID_B, name: 'Bia', canUpload: true },
      ],
      ADMIN,
    );
    render(<People c={c} />);
    const allow = screen.getByRole('button', { name: 'Allow Ana to share files' });
    expect(allow).toHaveAttribute('aria-pressed', 'false');
    const stop = screen.getByRole('button', { name: 'Stop Bia from sharing files' });
    expect(stop).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(allow);
    expect(r.api.allowFiles).toHaveBeenCalledWith(ME, { target: ID_A, allowed: true });
    await userEvent.click(stop);
    expect(r.api.allowFiles).toHaveBeenCalledWith(ME, { target: ID_B, allowed: false });
    act(() => r.signaling().emit({ event: 'peer_files', data: { peerId: ID_A, canUpload: true } }));
    expect(await screen.findByRole('button', { name: 'Stop Ana from sharing files' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('is not there for anybody else, and never for another administrator', async () => {
    const plain = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    const first = render(<People c={plain.c} />);
    expect(screen.queryByRole('button', { name: /share files/ })).not.toBeInTheDocument();
    first.unmount();
    const admin = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }], ADMIN);
    render(<People c={admin.c} />);
    expect(within(screen.getByRole('list')).queryByRole('button', { name: /share files/ })).not.toBeInTheDocument();
  });

  it('says why when the server refused', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], ADMIN);
    r.api.allowFiles.mockRejectedValueOnce(new ApiError(404, 'not_found', 'That person is not in the meeting.'));
    render(<People c={c} />);
    await userEvent.click(screen.getByRole('button', { name: 'Allow Ana to share files' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That person is not in the meeting.');
  });
});

vi.setConfig({ testTimeout: 30000 });
