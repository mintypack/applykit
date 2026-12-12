import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import * as messaging from '../../../src/lib/messaging';
import { listApplications, saveApplication } from '../../../src/lib/storage/applications';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application, Keywords, MatchScore, Posting, Resume } from '../../../src/lib/types';
import { JobSection } from '../../../src/ui/JobSection';

const TAB_ID = 5;
const WD = 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1';
const WD_APPLY = `${WD}/apply/applyManually`;
const SIMPLIFY = 'https://simplify.jobs/p/abc123';
const KEYWORDS: Keywords = { title: 'Engineer', company: 'Acme', location: 'Remote', high: [], low: [] };
const POSTING: Posting = { url: WD, title: 'Engineer', text: 'We need an engineer.', at: 1 };
const RESUME: Resume = { id: 'r1', name: 'Backend', isDefault: true, pdfName: 'cv.pdf', tex: null, updatedAt: 1 };
const SCORE: MatchScore = { score: 80, tier: 'Excellent', matched: [], missing: [] };

interface Props {
  tabUrl?: string;
  posting?: Posting | null;
  keywords?: Keywords | null;
}

function props({ tabUrl = WD, posting = POSTING, keywords = KEYWORDS }: Props = {}) {
  return { tabId: TAB_ID, tabUrl, posting, keywords, resume: RESUME, score: SCORE };
}

async function store(fields: Partial<Application> & Pick<Application, 'title' | 'company'>): Promise<Application> {
  return saveApplication(newApplication(fields, '2026-12-01'));
}

async function onlyApp(): Promise<Application> {
  const apps = await listApplications();
  expect(apps).toHaveLength(1);
  return apps[0] as Application;
}

describe('JobSection', () => {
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

  it('save posting creates a Saved entry with keywords', async () => {
    await browser.storage.session.set({ [`source:${TAB_ID}`]: 'LinkedIn' });
    render(<JobSection {...props()} />);

    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Engineer');
    expect((screen.getByLabelText('Company') as HTMLInputElement).value).toBe('Acme');
    const button = screen.getByRole('button', { name: 'Save posting' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    await waitFor(async () => expect(await listApplications()).toHaveLength(1));
    const app = await onlyApp();
    expect(app).toMatchObject({
      status: 'Saved',
      postingUrl: WD,
      applicationUrl: '',
      source: 'LinkedIn',
      keywords: KEYWORDS,
      posting: { title: 'Engineer', text: 'We need an engineer.' },
      location: 'Remote',
    });
    expect(await screen.findByText(/^In tracker: Saved since/)).toBeTruthy();
  });

  it('save posting captures the posting first when the tab has none', async () => {
    const sendSpy = vi.spyOn(messaging, 'send').mockResolvedValue(POSTING as never);
    render(<JobSection {...props({ posting: null })} />);

    const button = screen.getByRole('button', { name: 'Save posting' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    await waitFor(async () => expect(await listApplications()).toHaveLength(1));
    expect(sendSpy).toHaveBeenCalledWith('posting:capture', { tabId: TAB_ID, force: true });
    expect((await onlyApp()).posting).toEqual({ title: 'Engineer', text: 'We need an engineer.' });
    expect((await onlyApp()).source).toBe('acme.wd5.myworkdayjobs.com');
  });

  it('save as applied on a matched Saved entry moves it to Applied', async () => {
    const saved = await store({ title: 'Engineer', company: 'Acme', postingUrl: WD });
    render(<JobSection {...props({ tabUrl: WD_APPLY })} />);

    expect(await screen.findByText('In tracker: Saved since Dec 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save as applied' }));

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    const app = await onlyApp();
    expect(app.id).toBe(saved.id);
    expect(app.status).toBe('Applied');
    expect(app.postingUrl).toBe(WD);
    expect(app.applicationUrl).toBe(WD_APPLY);
    expect(app.resume).toEqual({ resumeId: 'r1', name: 'Backend', score: 80 });
    expect(app.history.map((h) => h.status)).toEqual(['Saved', 'Applied']);
  });

  it('save as applied keeps a later status', async () => {
    await store({ title: 'Engineer', company: 'Acme', postingUrl: WD, status: 'Interviewing' });
    render(<JobSection {...props({ tabUrl: WD_APPLY })} />);

    expect(await screen.findByText('In tracker: Interviewing since Dec 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save posting' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save as applied' }));

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    const app = await onlyApp();
    expect(app.status).toBe('Interviewing');
    expect(app.applicationUrl).toBe(WD_APPLY);
  });

  it('save as applied on a new entry starts at Applied and keeps a posting url with another key', async () => {
    const apply = 'https://acme.example.com/careers/apply/42';
    render(<JobSection {...props({ tabUrl: apply })} />);
    const button = screen.getByRole('button', { name: 'Save as applied' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    const app = await onlyApp();
    expect(app).toMatchObject({ status: 'Applied', postingUrl: WD, applicationUrl: apply, keywords: KEYWORDS });
    expect(app.history.map((h) => h.status)).toEqual(['Applied']);
  });

  it('asks about the same job and links on Yes', async () => {
    const other = await store({ title: 'Engineer', company: 'Acme', postingUrl: 'https://jobs.lever.co/acme/1' });
    render(<JobSection {...props()} />);

    expect(await screen.findByText('Is this the same job?')).toBeTruthy();
    expect(screen.getByText('Engineer at Acme, Saved Dec 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save as applied' }));

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    const app = await onlyApp();
    expect(app.id).toBe(other.id);
    expect(app.postingUrl).toBe('https://jobs.lever.co/acme/1');
    expect(app.applicationUrl).toBe(WD);
  });

  it('No creates a new entry', async () => {
    await store({ title: 'Engineer', company: 'Acme', postingUrl: 'https://jobs.lever.co/acme/1' });
    render(<JobSection {...props()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'No' }));
    expect(screen.queryByText('Is this the same job?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save as applied' }));

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    expect(await listApplications()).toHaveLength(2);
  });

  it('copies answers given on this job', async () => {
    await browser.storage.local.set({
      answerLog: [
        { question: 'Why us?', answer: 'Payments.', url: WD, at: 1 },
        { question: 'Why them?', answer: 'Other.', url: 'https://other.example.com/jobs/1', at: 2 },
      ],
    });
    render(<JobSection {...props()} />);
    const button = screen.getByRole('button', { name: 'Save as applied' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    expect((await onlyApp()).answers).toEqual([{ question: 'Why us?', answer: 'Payments.', at: 1 }]);
  });

  it('Yes on an imported entry then Save as applied copies the answers', async () => {
    await browser.storage.local.set({ answerLog: [{ question: 'Why us?', answer: 'Payments.', url: WD_APPLY, at: 1 }] });
    await store({ title: 'Engineer', company: 'Acme', postingUrl: SIMPLIFY, status: 'Applied' });
    render(<JobSection {...props({ tabUrl: WD_APPLY })} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save as applied' }));

    expect(await screen.findByText('Saved as applied')).toBeTruthy();
    const app = await onlyApp();
    expect(app.answers).toEqual([{ question: 'Why us?', answer: 'Payments.', at: 1 }]);
    expect(app.postingUrl).toBe(SIMPLIFY);
    expect(app.applicationUrl).toBe(WD_APPLY);
  });

  it('save posting never replaces a posting url', async () => {
    await store({ title: 'Engineer', company: 'Acme', postingUrl: SIMPLIFY });
    render(<JobSection {...props()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save posting' }));

    await waitFor(async () => expect((await onlyApp()).applicationUrl).toBe(WD));
    const app = await onlyApp();
    expect(app.postingUrl).toBe(SIMPLIFY);
    expect(app.status).toBe('Saved');
    expect(app.keywords).toEqual(KEYWORDS);
  });

  it('keywords arriving late fill only untouched fields', async () => {
    const { rerender } = render(<JobSection {...props({ keywords: null })} />);
    const title = screen.getByLabelText('Title') as HTMLInputElement;
    const company = screen.getByLabelText('Company') as HTMLInputElement;
    expect(title.value).toBe('');
    fireEvent.change(title, { target: { value: 'Staff Engineer' } });

    rerender(<JobSection {...props()} />);
    expect(title.value).toBe('Staff Engineer');
    expect(company.value).toBe('Acme');
  });

  it('lists every similar entry', async () => {
    await store({ title: 'Engineer', company: 'Acme', postingUrl: 'https://jobs.lever.co/acme/1' });
    await store({ title: 'Engineer', company: 'Acme Inc.', location: 'NYC', postingUrl: 'https://jobs.lever.co/acme/2' });
    render(<JobSection {...props()} />);

    expect(await screen.findByText('Is this the same job?')).toBeTruthy();
    expect(screen.getByText('Engineer at Acme Inc., NYC, Saved Dec 1')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Yes' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'No' })).toHaveLength(1);
  });

  it('buttons disabled without title or company', async () => {
    render(<JobSection {...props({ keywords: { ...KEYWORDS, company: '' } })} />);
    const savePosting = screen.getByRole('button', { name: 'Save posting' }) as HTMLButtonElement;
    const saveApplied = screen.getByRole('button', { name: 'Save as applied' }) as HTMLButtonElement;
    await waitFor(async () => expect(await listApplications()).toEqual([]));
    expect(savePosting.disabled).toBe(true);
    expect(saveApplied.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Company'), { target: { value: 'Acme' } });
    await waitFor(() => expect(saveApplied.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '  ' } });
    expect(savePosting.disabled).toBe(true);
    expect(saveApplied.disabled).toBe(true);
  });

  it('shows why the saved jobs could not load', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('Close other Applykit tabs and try again');
    });
    render(<JobSection {...props()} />);
    expect(await screen.findByText("Couldn't load your jobs: Close other Applykit tabs and try again")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save as applied' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
