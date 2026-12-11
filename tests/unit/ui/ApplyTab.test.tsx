import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser, type Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import * as messaging from '../../../src/lib/messaging';
import { addResume } from '../../../src/lib/storage/resumes';
import type { AutofillReport } from '../../../src/lib/types';
import { ApplyTab } from '../../../src/ui/ApplyTab';

const REPORT: AutofillReport = {
  filled: [{ frameId: 0, id: 'af-1', label: 'Email', section: '', source: 'rule' }],
  toCheck: [
    { frameId: 3, id: 'af-4', label: 'Veteran status', section: '', reason: 'Not in your profile yet.' },
    { frameId: 7, id: '', label: 'Embedded frame on forms.example.com', section: '', reason: 'Applykit could not reach this part of the page' },
  ],
  questions: [{ frameId: 0, id: 'af-9', label: 'Why this role?', maxLength: null }],
  errors: [{ message: 'Could not reach the endpoint', hint: 'Check the base URL' }],
  at: 1,
};

const TAB_ID = 5;

// The fake browser has no current window, so the active tab query is stubbed
async function seedTab() {
  vi.spyOn(browser.tabs, 'query').mockImplementation(async () => [
    { id: TAB_ID, title: 'Software Engineer I', url: 'https://jobs.example.com/apply' } as Browser.tabs.Tab,
  ]);
  return TAB_ID;
}

describe('ApplyTab', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('applykit');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders counts and Show buttons only for rows with a field id', async () => {
    const tabId = await seedTab();
    await browser.storage.session.set({ [`report:${tabId}`]: REPORT });
    render(<ApplyTab />);

    expect(await screen.findByText('Veteran status')).toBeTruthy();
    expect(screen.getByText('jobs.example.com')).toBeTruthy();
    expect(screen.getByText('Software Engineer I')).toBeTruthy();
    expect(document.querySelector('.tally')?.textContent).toBe('1 filled2 to check1 questions');
    expect(screen.getAllByRole('button', { name: 'Show' })).toHaveLength(1);
    expect(screen.getByText('Drafting comes in a later version')).toBeTruthy();
    expect(screen.getByText('Check the base URL')).toBeTruthy();
  });

  it('sends autofill:show with the frame and field id', async () => {
    const tabId = await seedTab();
    await browser.storage.session.set({ [`report:${tabId}`]: REPORT });
    const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(null);
    render(<ApplyTab />);

    fireEvent.click(await screen.findByRole('button', { name: 'Show' }));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('autofill:show', { tabId, frameId: 3, id: 'af-4' }));
  });

  it('shows a report written after mount', async () => {
    const tabId = await seedTab();
    render(<ApplyTab />);
    await screen.findByRole('button', { name: 'Autofill this page' });
    expect(screen.queryByText('Veteran status')).toBeNull();

    await browser.storage.session.set({ [`report:${tabId}`]: REPORT });
    expect(await screen.findByText('Veteran status')).toBeTruthy();
  });

  it('runs autofill with the default resume and shows Filling... meanwhile', async () => {
    const tabId = await seedTab();
    await addResume({ name: 'first' });
    const second = await addResume({ name: 'second' });
    expect(second.isDefault).toBe(false);
    let finish: (report: AutofillReport) => void = () => undefined;
    const sendSpy = vi.spyOn(messaging, 'send').mockImplementation(() => new Promise((resolve) => (finish = resolve as typeof finish)));
    render(<ApplyTab />);

    const select = (await screen.findByLabelText('Applying with')) as HTMLSelectElement;
    await waitFor(() => expect(select.selectedOptions[0]?.textContent).toBe('first'));
    fireEvent.click(screen.getByRole('button', { name: 'Autofill this page' }));
    expect(await screen.findByRole('button', { name: 'Filling...' })).toBeTruthy();
    expect(sendSpy).toHaveBeenCalledWith('autofill:run', { tabId, resumeId: select.value });
    finish(REPORT);
    expect(await screen.findByText('Veteran status')).toBeTruthy();
  });

  it('says so when there are no resumes', async () => {
    await seedTab();
    render(<ApplyTab />);
    expect(await screen.findByText('No resumes yet. Add one in Profile.')).toBeTruthy();
  });
});
