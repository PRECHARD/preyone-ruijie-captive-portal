import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiState = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../api/client', () => ({
  api: { get: apiState.get, post: apiState.post },
}));

import Support from '../pages/Support';

const MESSAGE = {
  uid: 42,
  subject: 'Voucher not working',
  fromName: 'Tendai Moyo',
  fromAddress: 'tendai@example.com',
  toName: null,
  toAddress: 'support@preyone.com',
  date: new Date('2026-12-23T08:00:00Z').toISOString(),
  seen: false,
  messageId: '<abc@example.com>',
};

beforeEach(() => {
  vi.clearAllMocks();
  apiState.get.mockImplementation(async (path: string) => {
    if (path === '/support/mailboxes') {
      return {
        configured: true,
        mailboxes: [
          { path: 'INBOX', name: 'INBOX', specialUse: 'Inbox', exists: 1 },
          { path: 'Drafts', name: 'Drafts', specialUse: 'Drafts', exists: 0 },
          { path: 'Trash', name: 'Trash', specialUse: 'Trash', exists: 0 },
        ],
      };
    }
    if (path.startsWith('/support/messages?')) return { configured: true, messages: [MESSAGE] };
    if (path.startsWith('/support/messages/42')) return { ...MESSAGE, text: 'My voucher stopped working this morning.' };
    if (path === '/support/contacts') return { configured: true, contacts: [] };
    return {};
  });
  apiState.post.mockResolvedValue({ message: 'Reply sent to tendai@example.com' });
});

describe('Support inbox', () => {
  it('lists messages and opens one into the reader', async () => {
    render(<Support />);
    await waitFor(() => expect(screen.getByText('Voucher not working')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Tendai Moyo/ }));
    await waitFor(() => expect(screen.getByText('My voucher stopped working this morning.')).toBeTruthy());
    expect(apiState.get).toHaveBeenCalledWith('/support/messages/42?mailbox=INBOX');
    // Reply is pre-addressed to the sender and threaded on the message id.
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('tendai@example.com');
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('Re: Voucher not working');
  });

  it('sends a branded reply from the composer', async () => {
    render(<Support />);
    await waitFor(() => expect(screen.getByText('Voucher not working')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Tendai Moyo/ }));
    await waitFor(() => expect(screen.getByText('My voucher stopped working this morning.')).toBeTruthy());

    const editor = screen.getByLabelText('Message');
    editor.innerHTML = 'We fixed your voucher.';
    fireEvent.input(editor);
    fireEvent.click(screen.getByRole('button', { name: 'Send Reply' }));

    await waitFor(() => expect(apiState.post).toHaveBeenCalledWith('/support/send', expect.objectContaining({
      to: 'tendai@example.com',
      subject: 'Re: Voucher not working',
      body: 'We fixed your voucher.',
      inReplyTo: '<abc@example.com>',
      clientName: 'Tendai Moyo',
    })));
    await waitFor(() => expect(screen.getByText('Reply sent to tendai@example.com')).toBeTruthy());
  });

  it('offers junk and trash actions on an inbox message', async () => {
    apiState.post.mockResolvedValue({ message: 'Message moved' });
    render(<Support />);
    await waitFor(() => expect(screen.getByText('Voucher not working')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Tendai Moyo/ }));
    await waitFor(() => expect(screen.getByText('My voucher stopped working this morning.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Trash' }));
    await waitFor(() => expect(apiState.post).toHaveBeenCalledWith('/support/messages/42/move', {
      from: 'INBOX',
      to: 'Trash',
    }));
  });

  it('saves a draft into the mailbox', async () => {
    apiState.post.mockResolvedValue({ message: 'Draft saved to the mailbox' });
    render(<Support />);
    await waitFor(() => expect(screen.getByText('Voucher not working')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Tendai Moyo/ }));
    await waitFor(() => expect(screen.getByText('My voucher stopped working this morning.')).toBeTruthy());

    const editor = screen.getByLabelText('Message');
    editor.innerHTML = 'Half-written reply';
    fireEvent.input(editor);
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/ }));

    await waitFor(() => expect(apiState.post).toHaveBeenCalledWith('/support/drafts', expect.objectContaining({
      to: 'tendai@example.com',
      body: 'Half-written reply',
    })));
  });

  it('shows the offline banner when the mailbox is not connected', async () => {
    apiState.get.mockResolvedValue({ configured: false, messages: [], mailboxes: [], contacts: [] });
    render(<Support />);
    await waitFor(() => expect(screen.getByText('Mailbox offline')).toBeTruthy());
    expect(screen.getAllByText(/SUPPORT_IMAP_/).length).toBeGreaterThan(0);
    expect(screen.getByText('SELECT A MESSAGE')).toBeTruthy();
  });

  it('switches folders from the rail', async () => {
    render(<Support />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Trash/ })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Trash/ }));
    await waitFor(() => expect(apiState.get).toHaveBeenCalledWith('/support/messages?mailbox=Trash'));
  });
});
