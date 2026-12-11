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
const PDF = { name: 'cv.pdf', type: 'application/pdf', bytes: new ArrayBuffer(4) };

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
    expect(screen.getByRole('button', { name: 'Draft' })).toBeTruthy();
    expect(screen.getByText('No posting captured, so drafts use only your profile and master.')).toBeTruthy();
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
    await addResume({ name: 'first', pdf: PDF });
    const second = await addResume({ name: 'second', pdf: PDF });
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

  it('lists only resumes that have a PDF', async () => {
    await seedTab();
    await addResume({ name: 'tex only', tex: '\\documentclass{article}' });
    await addResume({ name: 'with pdf', pdf: PDF });
    render(<ApplyTab />);
    const select = (await screen.findByLabelText('Applying with')) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['with pdf']);
  });

  it('shows Unlabelled field for a to-check row with no label', async () => {
    const tabId = await seedTab();
    const report: AutofillReport = { ...REPORT, toCheck: [{ frameId: 0, id: 'af-2', label: '', section: '', reason: 'Value was not accepted' }] };
    await browser.storage.session.set({ [`report:${tabId}`]: report });
    render(<ApplyTab />);
    expect(await screen.findByText('Unlabelled field')).toBeTruthy();
  });

  it('says so when no resume has a PDF', async () => {
    await seedTab();
    await addResume({ name: 'tex only', tex: 'x' });
    render(<ApplyTab />);
    expect(await screen.findByText('None of your resumes has a PDF yet. Add one in Profile.')).toBeTruthy();
  });

  it('says so when there are no resumes', async () => {
    await seedTab();
    render(<ApplyTab />);
    expect(await screen.findByText('No resumes yet. Add one in Profile.')).toBeTruthy();
  });

  describe('posting', () => {
    const POSTING = { url: 'https://jobs.example.com/jobs/1', title: 'Backend Engineer', text: 'x', at: 1 };

    it('shows the stored posting or says there is none', async () => {
      const tabId = await seedTab();
      const { unmount } = render(<ApplyTab />);
      expect(await screen.findByText('No posting yet. Open the job description, then use this page.')).toBeTruthy();
      unmount();
      await browser.storage.session.set({ [`posting:${tabId}`]: POSTING });
      render(<ApplyTab />);
      expect(await screen.findByText('Posting: Backend Engineer (jobs.example.com)')).toBeTruthy();
    });

    it('the panel asks for a capture when its tab finishes loading', async () => {
      const tabId = await seedTab();
      const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(null);
      render(<ApplyTab />);
      await screen.findByRole('button', { name: 'Autofill this page' });

      await fakeBrowser.tabs.onUpdated.trigger(tabId, { status: 'complete' }, { id: tabId } as Browser.tabs.Tab);
      await fakeBrowser.tabs.onUpdated.trigger(tabId, { url: 'https://jobs.example.com/apply' }, { id: tabId } as Browser.tabs.Tab);
      await fakeBrowser.tabs.onUpdated.trigger(tabId + 1, { status: 'complete' }, { id: tabId + 1 } as Browser.tabs.Tab);
      expect(sendSpy).not.toHaveBeenCalled();
      await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('posting:capture', { tabId, force: false }), { timeout: 3000 });
      expect(sendSpy.mock.calls.filter(([type]) => type === 'posting:capture')).toHaveLength(1);
    });

    it('the button forces a capture', async () => {
      const tabId = await seedTab();
      const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(null);
      render(<ApplyTab />);
      fireEvent.click(await screen.findByRole('button', { name: 'Use this page as the posting' }));
      await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('posting:capture', { tabId, force: true }));
    });

    it('pasted text is sent through posting:paste', async () => {
      const tabId = await seedTab();
      const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(null);
      render(<ApplyTab />);
      fireEvent.change(await screen.findByLabelText('Paste the posting'), { target: { value: 'We are hiring.' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save pasted posting' }));
      await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('posting:paste', { tabId, text: 'We are hiring.' }));
    });

    it("offers the opener tab's posting", async () => {
      vi.spyOn(browser.tabs, 'query').mockImplementation(async () => [
        { id: TAB_ID, title: 'Apply', url: 'https://jobs.example.com/apply', openerTabId: 2 } as Browser.tabs.Tab,
      ]);
      await browser.storage.session.set({ 'posting:2': POSTING });
      render(<ApplyTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'Use the posting from the tab you came from: Backend Engineer' }));
      await waitFor(async () => expect((await browser.storage.session.get(`posting:${TAB_ID}`))[`posting:${TAB_ID}`]).toEqual(POSTING));
      expect(await screen.findByText('Posting: Backend Engineer (jobs.example.com)')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /tab you came from/ })).toBeNull();
    });
  });
});
