import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import * as messaging from '../../../src/lib/messaging';
import type { RememberedEntry } from '../../../src/lib/types';
import { Remembered } from '../../../src/ui/Remembered';

const FIRST: RememberedEntry = {
  undoId: 'u1',
  text: 'Remembered: Why do you want this job?: Because of the team',
  at: 1,
  undo: { kind: 'answer', key: ' | why do you want this job', previous: null },
};
const SECOND: RememberedEntry = {
  undoId: 'u2',
  text: 'Remembered: Which team are you joining?: Platform',
  at: 2,
  undo: { kind: 'answer', key: ' | which team are you joining', previous: null },
};

describe('Remembered', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('remembered entries stay until dismissed', async () => {
    await browser.storage.session.set({ remembered: [FIRST, SECOND] });
    const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(null);
    render(<Remembered />);
    expect(await screen.findByText(FIRST.text)).toBeTruthy();

    vi.useFakeTimers();
    await act(async () => {
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    });
    vi.useRealTimers();
    expect(screen.getByText(FIRST.text)).toBeTruthy();
    expect(screen.getByText(SECOND.text)).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!);
    await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('memory:dismiss', { undoId: 'u1' }));
    await browser.storage.session.set({ remembered: [SECOND] });
    await waitFor(() => expect(screen.queryByText(FIRST.text)).toBeNull());
    expect(screen.getByText(SECOND.text)).toBeTruthy();
  });

  it('Undo sends memory:undo with its own id', async () => {
    await browser.storage.session.set({ remembered: [FIRST, SECOND] });
    const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(null);
    render(<Remembered />);
    await screen.findByText(SECOND.text);
    fireEvent.click(screen.getAllByRole('button', { name: 'Undo' })[1]!);
    await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('memory:undo', { undoId: 'u2' }));
  });

  it('shows the send error', async () => {
    await browser.storage.session.set({ remembered: [FIRST] });
    vi.spyOn(messaging, 'send').mockRejectedValue(new Error('Background is gone'));
    render(<Remembered />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Background is gone')).toBeTruthy();
  });

  it('renders nothing when there is nothing remembered', async () => {
    const { container } = render(<Remembered />);
    await act(async () => undefined);
    expect(container.textContent).toBe('');
  });
});
