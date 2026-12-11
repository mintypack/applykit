import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveApplications } from '../../../src/lib/storage/applications';
import { toCsv } from '../../../src/lib/tracker/csv';
import { SIMPLIFY_COLUMNS } from '../../../src/lib/tracker/simplify';
import { newApplication, todayIso } from '../../../src/lib/tracker/status';
import { CsvActions } from '../../../src/ui/CsvActions';

function csvFile(rows: string[][], columns: readonly string[] = SIMPLIFY_COLUMNS): File {
  return new File([toCsv([[...columns], ...rows])], 'jobs.csv', { type: 'text/csv' });
}

function simplifyRow(title: string, company: string): string[] {
  return [title, company, 'Remote', `https://simplify.jobs/${company}`, '2026-11-02', 'APPLIED', '2026-11-02', 'No', 'N/A', '', 'Full-time'];
}

function choose(file: File) {
  fireEvent.change(screen.getByLabelText('Import Simplify CSV'), { target: { files: [file] } });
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
});
