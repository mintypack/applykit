import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getSettings } from '../../../src/lib/storage/settings';
import { SettingsTab } from '../../../src/ui/SettingsTab';

describe('SettingsTab', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(cleanup);

  it('renders with defaults', async () => {
    render(<SettingsTab />);
    expect(await screen.findByDisplayValue('https://openrouter.ai/api/v1')).toBeTruthy();
    expect((screen.getByLabelText('Tailoring and cover letters') as HTMLSelectElement).value).toBe('high');
    expect(screen.getByText('Stored on this computer in plain text.')).toBeTruthy();
  });

  it('saves a Default effort as null on blur', async () => {
    render(<SettingsTab />);
    const select = (await screen.findByLabelText('Tailoring and cover letters')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.blur(select);
    await waitFor(async () => expect((await getSettings()).effort.tailoring).toBeNull());
  });

  it("MemorySection shows the reply's message", async () => {
    vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async () => ({ ok: false, message: 'Memory is full' }));
    render(<SettingsTab />);
    fireEvent.change(await screen.findByLabelText('New note'), { target: { value: 'Something' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Memory is full')).toBeTruthy();
  });

  it('MemorySection lists notes and saved answers', async () => {
    await fakeBrowser.storage.local.set({
      memory: {
        notes: [{ id: 'n1', text: 'Likes plain words', source: 'manual', at: 1 }],
        answers: [{ id: 'a1', question: 'Why us?', section: 'Extra', key: 'k', answer: 'Good fit', at: 1 }],
      },
    });
    render(<SettingsTab />);
    expect(await screen.findByText('Likes plain words')).toBeTruthy();
    expect(screen.getByText('Why us?')).toBeTruthy();
    expect(screen.getByText('Good fit')).toBeTruthy();
  });

  it('masks the API key', async () => {
    render(<SettingsTab />);
    const input = (await screen.findByLabelText('API key')) as HTMLInputElement;
    expect(input.type).toBe('password');
  });
});
