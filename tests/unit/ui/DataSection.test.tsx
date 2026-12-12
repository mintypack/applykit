import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { makeBackup } from '../../../src/lib/backup';
import { listApplications, saveApplications } from '../../../src/lib/storage/applications';
import { addResume } from '../../../src/lib/storage/resumes';
import { DEFAULT_SETTINGS, getSettings } from '../../../src/lib/storage/settings';
import { formatShortDate, newApplication, todayIso } from '../../../src/lib/tracker/status';
import { DataSection } from '../../../src/ui/DataSection';

const EXPORTED_AT = new Date(2025, 2, 4, 12).getTime();

async function wipeDb() {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function backupFile(jobs: number, baseUrl = DEFAULT_SETTINGS.baseUrl): Promise<File> {
  await fakeBrowser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, baseUrl } });
  await addResume({ name: 'Main' });
  await saveApplications(Array.from({ length: jobs }, (_, i) => newApplication({ title: `Engineer ${i}`, company: 'Acme' }, '2026-12-01')));
  const backup = { ...(await makeBackup({ includeApiKey: false })), exportedAt: EXPORTED_AT };
  await wipeDb();
  await fakeBrowser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-now' } });
  return new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' });
}

function choose(file: File) {
  fireEvent.change(screen.getByLabelText('Restore from a backup file'), { target: { files: [file] } });
}

const DROPPED = 'The API key will not be kept because the endpoint changed.';

const CONFIRM = `This replaces your profile, resumes, jobs, memory and settings with the backup from ${formatShortDate(todayIso(new Date(EXPORTED_AT)))}. Replace?`;

describe('DataSection', () => {
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    fakeBrowser.reset();
    await wipeDb();
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('DataSection confirms before restoring', async () => {
    const file = await backupFile(2);
    render(<DataSection />);
    expect(screen.getByRole('heading', { name: 'Data' })).toBeTruthy();
    expect((screen.getByLabelText('Include API key') as HTMLInputElement).checked).toBe(false);

    choose(file);
    expect(await screen.findByText(CONFIRM)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(CONFIRM)).toBeNull());
    expect(await listApplications()).toHaveLength(0);

    choose(file);
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Restored 2 jobs and 1 resume.')).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await listApplications()).toHaveLength(2);
  });

  it('pluralizes one job', async () => {
    const file = await backupFile(1);
    render(<DataSection />);
    choose(file);
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Restored 1 job and 1 resume.')).toBeTruthy();
  });

  it('a backup for the same endpoint keeps the key without a warning', async () => {
    const file = await backupFile(1);
    render(<DataSection />);
    choose(file);
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Restored 1 job and 1 resume.')).toBeTruthy();
    expect(screen.queryByText(DROPPED)).toBeNull();
    expect((await getSettings()).apiKey).toBe('sk-now');
  });

  it('a backup for another endpoint shows it and clears the key', async () => {
    const file = await backupFile(1, 'http://localhost:11434/v1');
    render(<DataSection />);
    choose(file);
    expect(await screen.findByText('Endpoint: http://localhost:11434/v1')).toBeTruthy();
    expect(screen.getByText(DROPPED)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Restored 1 job and 1 resume.')).toBeTruthy();
    expect(await getSettings()).toMatchObject({ baseUrl: 'http://localhost:11434/v1', apiKey: '' });
  });

  it('shows the problem with a bad file and does not reload', async () => {
    render(<DataSection />);
    choose(new File([JSON.stringify({ format: 'other' })], 'x.json'));
    expect(await screen.findByText("This isn't an Applykit backup")).toBeTruthy();
    choose(new File(['not json'], 'x.json'));
    expect(await screen.findByText("This isn't an Applykit backup")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('downloads a backup without the key by default', async () => {
    await fakeBrowser.storage.local.set({ settings: { apiKey: 'sk-secret' } });
    let saved: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved = blob as Blob;
      return 'blob:x';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    render(<DataSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Download backup' }));
    await waitFor(() => expect(clicked).toHaveBeenCalled());
    expect((clicked.mock.contexts[0] as HTMLAnchorElement).download).toBe(`applykit-backup-${todayIso()}.json`);
    const backup = JSON.parse(await (saved as unknown as Blob).text()) as { settings: { apiKey: string } };
    expect(backup.settings.apiKey).toBe('');
  });
});
