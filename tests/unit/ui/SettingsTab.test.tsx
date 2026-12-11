import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getSettings } from '../../../src/lib/storage/settings';
import { SettingsTab } from '../../../src/ui/SettingsTab';

describe('SettingsTab', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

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

  it('MemorySection sends edits and deletes as messages and shows a failure', async () => {
    await fakeBrowser.storage.local.set({
      memory: { notes: [{ id: 'n1', text: 'Likes plain words', source: 'manual', at: 1 }], answers: [] },
    });
    const sent = vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async () => ({ ok: false, message: 'Nope' }));
    render(<SettingsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Nope')).toBeTruthy();
    expect(sent).toHaveBeenCalledWith({ type: 'memory:deleteNote', id: 'n1' });
    expect(((await fakeBrowser.storage.local.get('memory')).memory as { notes: unknown[] }).notes).toHaveLength(1);
  });

  it('MemorySection shows an error when the send fails', async () => {
    await fakeBrowser.storage.local.set({
      memory: { notes: [{ id: 'n1', text: 'Likes plain words', source: 'manual', at: 1 }], answers: [] },
    });
    vi.spyOn(browser.runtime, 'sendMessage').mockRejectedValue(new Error('No background'));
    render(<SettingsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('No background')).toBeTruthy();
  });

  it('MemorySection refreshes when memory changes in storage', async () => {
    render(<SettingsTab />);
    expect(await screen.findByText('No notes yet.')).toBeTruthy();
    await fakeBrowser.storage.local.set({
      memory: { notes: [{ id: 'n9', text: 'Learned in background', source: 'style', at: 1 }], answers: [] },
    });
    expect(await screen.findByText('Learned in background')).toBeTruthy();
  });

  it('a restore replaces the settings on screen, and a blur afterwards keeps them', async () => {
    await fakeBrowser.storage.local.set({ settings: { model: 'old-model' } });
    render(<SettingsTab />);
    const model = (await screen.findByLabelText('Model')) as HTMLInputElement;
    expect(model.value).toBe('old-model');
    await fakeBrowser.storage.local.set({ settings: { ...(await getSettings()), model: 'new-model' } });
    await waitFor(() => expect(model.value).toBe('new-model'));
    fireEvent.focus(model);
    fireEvent.blur(model);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await getSettings()).model).toBe('new-model');
  });

  it('masks the API key', async () => {
    render(<SettingsTab />);
    const input = (await screen.findByLabelText('API key')) as HTMLInputElement;
    expect(input.type).toBe('password');
  });

  it('a failed connection test shows its hint', async () => {
    vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async () => ({
      ok: false,
      message: 'LLM request failed (403)',
      hint: 'Set OLLAMA_ORIGINS',
    }));
    render(<SettingsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('LLM request failed (403)')).toBeTruthy();
    expect(screen.getByText('Set OLLAMA_ORIGINS')).toBeTruthy();
  });
});
