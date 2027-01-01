import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listApplications, saveApplication, saveApplications } from '../../../src/lib/storage/applications';
import { toCsv } from '../../../src/lib/tracker/csv';
import { SIMPLIFY_COLUMNS, applicationsToCsv } from '../../../src/lib/tracker/simplify';
import { newApplication, todayIso } from '../../../src/lib/tracker/status';
import { CsvActions } from '../../../src/ui/CsvActions';

function csvFile(rows: string[][], columns: readonly string[] = SIMPLIFY_COLUMNS): File {
  return new File([toCsv([[...columns], ...rows])], 'jobs.csv', { type: 'text/csv' });
}

function simplifyRow(title: string, company: string): string[] {
  return [title, company, 'Remote', `https://simplify.jobs/${company}`, '2026-11-02', 'APPLIED', '2026-11-02', 'No', 'N/A', '', 'Full-time'];
}

function choose(file: File, label = 'Import Simplify CSV') {
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
}

describe('CsvActions', () => {
  beforeEach(async () => {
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

  it('import reports counts', async () => {
    render(<CsvActions />);
    choose(csvFile([simplifyRow('Engineer', 'Acme'), simplifyRow('Designer', 'Globex')]));
    expect(await screen.findByText('Added 2, updated 0, unchanged 0')).toBeTruthy();
  });

  it('import reports unknown statuses', async () => {
    render(<CsvActions />);
    const odd = simplifyRow('Engineer', 'Acme');
    odd[5] = 'PONDERING';
    choose(csvFile([odd]));
    expect(await screen.findByText('Added 1, updated 0, unchanged 0')).toBeTruthy();
    expect(screen.getByText(/^Imported as Applied: /).textContent).toContain('PONDERING');
  });

  it('import error is shown', async () => {
    render(<CsvActions />);
    choose(csvFile([['Engineer', 'Acme']], ['Job Title', 'Company Name']));
    expect(await screen.findByText(/missing column/)).toBeTruthy();
  });

  it('export downloads the csv in listApplications order', async () => {
    await saveApplications([
      newApplication({ title: 'Older', company: 'Acme', status: 'Applied', statusDate: '2026-10-01' }, '2026-10-01'),
      newApplication({ title: 'Newer', company: 'Acme', status: 'Applied', statusDate: '2026-12-01' }, '2026-12-01'),
    ]);
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((made: Blob) => {
      blob = made;
      return 'blob:test';
    });
    URL.revokeObjectURL = vi.fn();
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    render(<CsvActions />);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(name).toBe(`applykit-jobs-${todayIso()}.csv`));
    const text = await blob?.text();
    const lines = (text ?? '').split(/\r?\n/);
    expect(lines[1]).toMatch(/^Newer,/);
    expect(lines[2]).toMatch(/^Older,/);
  });

  it('export failure is shown', async () => {
    render(<CsvActions />);
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('Close other Applykit tabs and try again');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Close other Applykit tabs and try again')).toBeTruthy();
  });

  describe('edited csv', () => {
    const job = () =>
      newApplication({ title: 'Engineer', company: 'Acme', postingUrl: 'https://jobs.example.com/1', status: 'Applied', statusDate: '2026-11-02' }, '2026-11-02');
    const ghosted = (app: ReturnType<typeof job>) =>
      new File([applicationsToCsv([app]).replace('APPLIED', 'GHOSTED')], 'edited.csv', { type: 'text/csv' });

    it('previews the change and saves it only on Apply', async () => {
      const app = job();
      await saveApplications([app]);
      render(<CsvActions />);
      choose(ghosted(app), 'Import edited CSV');
      expect(await screen.findByText('Applied to Ghosted: 1')).toBeTruthy();
      expect(screen.getByText('Engineer, Acme')).toBeTruthy();
      expect((await listApplications())[0]?.status).toBe('Applied');
      fireEvent.click(screen.getByRole('button', { name: 'Apply 1 change' }));
      expect(await screen.findByText('Updated 1 job')).toBeTruthy();
      expect((await listApplications())[0]?.status).toBe('Ghosted');
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });

    it('Cancel saves nothing', async () => {
      const app = job();
      await saveApplications([app]);
      render(<CsvActions />);
      choose(ghosted(app), 'Import edited CSV');
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText('Applied to Ghosted: 1')).toBeNull();
      expect((await listApplications())[0]?.status).toBe('Applied');
    });

    it('a job changed after the preview is previewed again before saving', async () => {
      const app = job();
      await saveApplications([app]);
      render(<CsvActions />);
      choose(ghosted(app), 'Import edited CSV');
      const apply = await screen.findByRole('button', { name: 'Apply 1 change' });
      await saveApplication({ ...app, status: 'Interviewing' });
      fireEvent.click(apply);
      expect(await screen.findByText('Your jobs changed since this preview. Check it again.')).toBeTruthy();
      expect(screen.getByText('Interviewing to Ghosted: 1')).toBeTruthy();
      expect((await listApplications())[0]?.status).toBe('Interviewing');
    });

    it('a file with nothing to change offers no Apply', async () => {
      const app = job();
      await saveApplications([app]);
      render(<CsvActions />);
      choose(new File([applicationsToCsv([app])], 'same.csv'), 'Import edited CSV');
      expect(await screen.findByText('Nothing to change')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Apply/ })).toBeNull();
    });
  });
});
