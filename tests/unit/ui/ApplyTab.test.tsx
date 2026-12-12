import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser, type Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import * as messaging from '../../../src/lib/messaging';
import { listApplications, saveApplication } from '../../../src/lib/storage/applications';
import { addResume } from '../../../src/lib/storage/resumes';
import { newApplication } from '../../../src/lib/tracker/status';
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
    vi.useRealTimers();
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
    await addResume({ name: 'first', pdf: PDF, text: 'x' });
    const second = await addResume({ name: 'second', pdf: PDF, text: 'x' });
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
    await addResume({ name: 'with pdf', pdf: PDF, text: 'x' });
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

  describe('match score', () => {
    const KEYWORDS = {
      title: 'Engineer',
      company: 'Acme',
      location: '',
      high: [{ term: 'Python', variants: [] }],
      low: [{ term: 'Kafka', variants: [] }],
    };
    const reply = { ok: true, keywords: KEYWORDS };
    const OTHER_PAGE = 'https://news.example.com/story';

    function optionValue(select: HTMLSelectElement, name: string): string | undefined {
      return Array.from(select.options).find((o) => o.textContent === name)?.value;
    }

    async function seedPage(url: string) {
      vi.spyOn(browser.tabs, 'query').mockImplementation(async () => [{ id: TAB_ID, title: 'Page', url } as Browser.tabs.Tab]);
    }

    function mockSend(captured: unknown = null) {
      return vi.spyOn(messaging, 'send').mockImplementation((async (type: string) => {
        if (type === 'match:keywords') return reply;
        if (type === 'posting:capture') return captured;
        return null;
      }) as never);
    }

    it("does not override the owner's pick", async () => {
      await seedPage('https://boards.greenhouse.io/acme/jobs/1');
      await addResume({ name: 'A', pdf: PDF, text: 'Python Kafka' });
      await addResume({ name: 'B', pdf: PDF, text: 'Kafka' });
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vi.spyOn(messaging, 'send').mockImplementation((async (type: string) => {
        if (type === 'match:keywords') {
          await gate;
          return reply;
        }
        return null;
      }) as never);
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: { url: 'https://boards.greenhouse.io/acme/jobs/1', title: 'Eng', text: 'x', at: 1 } });
      render(<ApplyTab />);

      const select = (await screen.findByLabelText('Applying with')) as HTMLSelectElement;
      await screen.findByText('Posting: Eng (boards.greenhouse.io)');
      fireEvent.change(select, { target: { value: optionValue(select, 'B') } });
      release();
      expect(await screen.findByText('A 100% Excellent')).toBeTruthy();
      expect(select.value).toBe(optionValue(select, 'B'));
    });

    it('preselects the best resume when the owner has not chosen', async () => {
      await seedPage('https://boards.greenhouse.io/acme/jobs/1');
      await addResume({ name: 'A', pdf: PDF, text: 'Kafka' });
      await addResume({ name: 'B', pdf: PDF, text: 'Python Kafka' });
      mockSend();
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: { url: 'https://boards.greenhouse.io/acme/jobs/1', title: 'Eng', text: 'x', at: 1 } });
      render(<ApplyTab />);

      const select = (await screen.findByLabelText('Applying with')) as HTMLSelectElement;
      await waitFor(() => expect(optionValue(select, 'B')).toBe(select.value));
    });

    it('a posting the owner set is scored by itself', async () => {
      await seedPage(OTHER_PAGE);
      await addResume({ name: 'A', pdf: PDF, text: 'Python' });
      const posting = { url: OTHER_PAGE, title: 'Story', text: 'Python wanted', at: 1 };
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: posting });
      const sendSpy = mockSend(posting);
      render(<ApplyTab />);

      await screen.findByRole('button', { name: 'Score this page' });
      expect(sendSpy.mock.calls.filter(([type]) => type === 'match:keywords')).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: 'Use this page as the posting' }));
      await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('match:keywords', { tabId: TAB_ID }));
      expect(screen.queryByRole('button', { name: 'Score this page' })).toBeNull();
    });

    it("a recapture of the same posting keeps the owner's pick", async () => {
      await seedPage('https://boards.greenhouse.io/acme/jobs/1');
      await addResume({ name: 'A', pdf: PDF, text: 'Python Kafka' });
      await addResume({ name: 'B', pdf: PDF, text: 'Kafka' });
      const sendSpy = mockSend();
      const posting = { url: 'https://boards.greenhouse.io/acme/jobs/1', title: 'Eng', text: 'x', at: 1 };
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: posting });
      render(<ApplyTab />);

      const select = (await screen.findByLabelText('Applying with')) as HTMLSelectElement;
      await screen.findByText('A 100% Excellent');
      fireEvent.change(select, { target: { value: optionValue(select, 'B') } });
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: { ...posting, at: 2 } });
      await waitFor(() => expect(sendSpy.mock.calls.filter(([type]) => type === 'match:keywords')).toHaveLength(2));
      await screen.findByText('A 100% Excellent');
      expect(select.value).toBe(optionValue(select, 'B'));
    });
  });

  describe('job', () => {
    const KEYWORDS = { title: 'Engineer', company: 'Acme', location: '', high: [], low: [] };
    const JOB_A = 'https://boards.greenhouse.io/acme/jobs/1';
    const JOB_B = 'https://boards.greenhouse.io/acme/jobs/2';

    function showTab(id: number, url: string) {
      vi.spyOn(browser.tabs, 'query').mockImplementation(async () => [{ id, title: 'Page', url } as Browser.tabs.Tab]);
    }

    it('a new page forgets the Yes and the typed title', async () => {
      showTab(TAB_ID, JOB_A);
      await saveApplication(newApplication({ title: 'Engineer', company: 'Acme', postingUrl: 'https://jobs.lever.co/acme/9' }));
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: { url: JOB_A, title: 'Eng', text: 'a', at: 1 } });
      vi.spyOn(messaging, 'send').mockImplementation((async (type: string) =>
        type === 'match:keywords' ? { ok: true, keywords: KEYWORDS } : null) as never);
      render(<ApplyTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
      expect(screen.queryByText('Is this the same job?')).toBeNull();
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Typed' } });

      showTab(TAB_ID, JOB_B);
      await browser.storage.session.set({ [`posting:${TAB_ID}`]: { url: JOB_B, title: 'Eng', text: 'b', at: 2 } });
      await fakeBrowser.tabs.onUpdated.trigger(TAB_ID, { url: JOB_B }, { id: TAB_ID } as Browser.tabs.Tab);

      expect(await screen.findByText('Is this the same job?')).toBeTruthy();
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Engineer');
      fireEvent.click(screen.getByRole('button', { name: 'Save as applied' }));
      expect(await screen.findByText('Saved as applied')).toBeTruthy();
      const apps = await listApplications();
      expect(apps).toHaveLength(2);
      expect(apps.find((app) => app.applicationUrl === JOB_B)?.postingUrl).toBe('');
    });

    it('a tab without a posting gets no keywords from the last tab', async () => {
      showTab(1, JOB_A);
      await browser.storage.session.set({ 'posting:1': { url: JOB_A, title: 'Eng', text: 'a', at: 1 } });
      vi.spyOn(messaging, 'send').mockImplementation((async (type: string) =>
        type === 'match:keywords' ? { ok: true, keywords: KEYWORDS } : null) as never);
      render(<ApplyTab />);
      await waitFor(() => expect((screen.getByLabelText('Company') as HTMLInputElement).value).toBe('Acme'));

      showTab(2, 'https://news.example.com/story');
      await fakeBrowser.tabs.onActivated.trigger({ tabId: 2, windowId: 1 });

      await screen.findByText('No posting yet. Open the job description, then use this page.');
      await waitFor(() => expect(screen.getByText('news.example.com')).toBeTruthy());
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Company') as HTMLInputElement).value).toBe('');
    });
  });

  describe('posting', () => {
    const POSTING ={ url: 'https://jobs.example.com/jobs/1', title: 'Backend Engineer', text: 'x', at: 1 };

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
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

      await fakeBrowser.tabs.onUpdated.trigger(tabId, { status: 'complete' }, { id: tabId } as Browser.tabs.Tab);
      await fakeBrowser.tabs.onUpdated.trigger(tabId, { url: 'https://jobs.example.com/apply' }, { id: tabId } as Browser.tabs.Tab);
      await fakeBrowser.tabs.onUpdated.trigger(tabId + 1, { status: 'complete' }, { id: tabId + 1 } as Browser.tabs.Tab);
      await vi.advanceTimersByTimeAsync(999);
      expect(sendSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(sendSpy).toHaveBeenCalledWith('posting:capture', { tabId, force: false });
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
