import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser, type Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { App } from '../../../src/entrypoints/sidepanel/App';
import * as messaging from '../../../src/lib/messaging';
import { notifyApplicationsChanged } from '../../../src/lib/storage/applications';
import type { AutofillReport } from '../../../src/lib/types';

const TAB_ID = 5;
const REPORT: AutofillReport = {
  filled: [],
  toCheck: [],
  questions: [
    { frameId: 0, id: 'af-2', label: 'Anything else?', maxLength: null },
    { frameId: 3, id: 'af-9', label: 'Why this role?', maxLength: 500 },
  ],
  errors: [],
  at: 1,
};

describe('App', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    // The fake browser has no current window, so the active tab query is stubbed
    vi.spyOn(browser.tabs, 'query').mockImplementation(async () => [
      { id: TAB_ID, title: 'Engineer', url: 'https://jobs.example.com/apply' } as Browser.tabs.Tab,
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('App has four tabs in order', () => {
    vi.spyOn(messaging, 'send').mockResolvedValue(null);
    render(<App />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Apply', 'Tracker', 'Profile', 'Settings']);
  });

  it('panel switches to Apply and opens the requested card', async () => {
    await browser.storage.session.set({ [`report:${TAB_ID}`]: REPORT });
    const sendSpy = vi
      .spyOn(messaging, 'send')
      .mockImplementation((async (type: string) => (type === 'draft:make' ? { ok: true, text: 'Because.', unverified: [] } : null)) as typeof messaging.send);
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
    expect(screen.getByRole('tab', { name: 'Profile' }).getAttribute('aria-selected')).toBe('true');

    await browser.storage.session.set({ [`draftRequest:${TAB_ID}`]: { frameId: 3, id: 'af-9' } });

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Apply' }).getAttribute('aria-selected')).toBe('true'));
    expect(await screen.findByDisplayValue('Because.')).toBeTruthy();
    expect(sendSpy.mock.calls.filter(([type]) => type === 'draft:make')).toEqual([
      ['draft:make', { tabId: TAB_ID, question: 'Why this role?', maxLength: 500, note: null }],
    ]);
    expect(scrolled.mock.contexts).toContain(document.getElementById('answer-3-af-9'));
    await waitFor(async () => expect((await browser.storage.session.get(`draftRequest:${TAB_ID}`))[`draftRequest:${TAB_ID}`]).toBeUndefined());
  });
  it('a request already stored when the panel mounts drafts its card', async () => {
    await browser.storage.session.set({ [`report:${TAB_ID}`]: REPORT, [`draftRequest:${TAB_ID}`]: { frameId: 3, id: 'af-9' } });
    const sendSpy = vi
      .spyOn(messaging, 'send')
      .mockImplementation((async (type: string) => (type === 'draft:make' ? { ok: true, text: 'Because.', unverified: [] } : null)) as typeof messaging.send);
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    render(<App />);

    expect(await screen.findByDisplayValue('Because.')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Apply' }).getAttribute('aria-selected')).toBe('true');
    expect(sendSpy.mock.calls.filter(([type]) => type === 'draft:make')).toEqual([
      ['draft:make', { tabId: TAB_ID, question: 'Why this role?', maxLength: 500, note: null }],
    ]);
    await waitFor(async () => expect((await browser.storage.session.get(`draftRequest:${TAB_ID}`))[`draftRequest:${TAB_ID}`]).toBeUndefined());
  });

  it('activating a tab that holds a request switches to Apply', async () => {
    const OTHER = 7;
    vi.spyOn(messaging, 'send').mockResolvedValue(null);
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
    await browser.storage.session.set({ [`draftRequest:${OTHER}`]: { frameId: 0, id: 'af-1' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole('tab', { name: 'Profile' }).getAttribute('aria-selected')).toBe('true');

    vi.mocked(browser.tabs.query).mockImplementation(async () => [
      { id: OTHER, title: 'Other', url: 'https://jobs.example.com/other' } as Browser.tabs.Tab,
    ]);
    await fakeBrowser.tabs.onActivated.trigger({ tabId: OTHER, windowId: 1 });
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Apply' }).getAttribute('aria-selected')).toBe('true'));
  });

  it('a restore reloads the panel', async () => {
    vi.spyOn(messaging, 'send').mockResolvedValue(null);
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    try {
      render(<App />);
      notifyApplicationsChanged('changed');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(reload).not.toHaveBeenCalled();
      notifyApplicationsChanged('restored');
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
