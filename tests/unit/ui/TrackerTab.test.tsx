import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { listApplications, saveApplication, saveApplications } from '../../../src/lib/storage/applications';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application, Status } from '../../../src/lib/types';
import { TrackerTab } from '../../../src/ui/TrackerTab';

function app(title: string, company: string, status: Status = 'Applied', statusDate = '2026-12-01'): Application {
  return newApplication({ title, company, status, statusDate }, '2026-12-01');
}

describe('TrackerTab', () => {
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

  it('lists jobs with counts per filter', async () => {
    await saveApplications([
      app('A1', 'Acme'),
      app('A2', 'Acme'),
      app('A3', 'Acme'),
      app('R1', 'Initech', 'Rejected'),
      app('R2', 'Initech', 'Rejected'),
      app('S1', 'Umbrella', 'Saved'),
    ]);
    render(<TrackerTab />);
    expect(await screen.findByText('6 jobs')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Applied 3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Saved 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Offer 0' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Closed 2' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('hides the Saved filter when nothing is saved', async () => {
    await saveApplication(app('A1', 'Acme'));
    render(<TrackerTab />);
    await screen.findByText('1 jobs');
    expect(screen.queryByRole('button', { name: /^Saved/ })).toBeNull();
  });

  it('search narrows by company or title', async () => {
    await saveApplications([app('Engineer', 'Globex'), app('Designer', 'Globex'), app('Engineer', 'Acme')]);
    render(<TrackerTab />);
    await screen.findByText('3 jobs');
    fireEvent.change(screen.getByPlaceholderText('Search company or title'), { target: { value: 'glob' } });
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(within(row).getByText(/Globex/)).toBeTruthy();
  });

  it('changing status in an expanded row saves it', async () => {
    await saveApplication(app('Engineer', 'Acme'));
    render(<TrackerTab />);
    fireEvent.click(await screen.findByText('Engineer'));
    expect(screen.getByText('None recorded')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Screening' } });
    await waitFor(async () => {
      const [stored] = await listApplications();
      expect(stored?.status).toBe('Screening');
      expect(stored?.history).toHaveLength(2);
    });
  });

  it('shows a status change that could not be saved', async () => {
    await saveApplication(app('Engineer', 'Acme'));
    render(<TrackerTab />);
    fireEvent.click(await screen.findByText('Engineer'));
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('Close other Applykit tabs and try again');
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Screening' } });
    expect(await screen.findByText("Couldn't save the status: Close other Applykit tabs and try again")).toBeTruthy();
  });

  it('expanded row links to the posting', async () => {
    await saveApplications([
      { ...app('With', 'Acme'), applicationUrl: 'https://acme.example/apply', resume: { resumeId: 'r', name: 'Backend', score: 82 } },
      app('Without', 'Acme'),
    ]);
    render(<TrackerTab />);
    fireEvent.click(await screen.findByText('With'));
    const link = screen.getByRole('link', { name: 'Open' });
    expect(link.getAttribute('href')).toBe('https://acme.example/apply');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer');
    expect(screen.getByText('Backend 82%')).toBeTruthy();
    fireEvent.click(screen.getByText('Without'));
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('shows 100 then more', async () => {
    await saveApplications(Array.from({ length: 120 }, (_, i) => app(`Job ${i}`, 'Acme')));
    render(<TrackerTab />);
    await screen.findByText('120 jobs');
    expect(screen.getAllByRole('listitem')).toHaveLength(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show 20 more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(120);
  });

  it('re-reads when another page writes', async () => {
    render(<TrackerTab />);
    await screen.findByText('0 jobs');
    await saveApplication(app('Late arrival', 'Acme'));
    expect(await screen.findByText('Late arrival')).toBeTruthy();
  });

  it('re-reads on a message from another channel object', async () => {
    render(<TrackerTab />);
    await screen.findByText('0 jobs');
    const other = new BroadcastChannel('applykit-applications');
    await saveApplications([app('Other page', 'Acme')]);
    other.postMessage('changed');
    expect(await screen.findByText('Other page')).toBeTruthy();
    other.close();
  });

  it('colours the status by its class', async () => {
    await saveApplications([app('Won', 'Acme', 'Offer'), app('Lost', 'Initech', 'Rejected')]);
    render(<TrackerTab />);
    await screen.findByText('Won');
    expect(screen.getByText('Offer', { selector: 'span' }).className).toBe('status-offer');
    expect(screen.getByText('Rejected', { selector: 'span' }).className).toBe('status-rejected');
  });

  it('falls back to All when the active filter disappears', async () => {
    await saveApplication(app('Only saved', 'Acme', 'Saved'));
    render(<TrackerTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Saved 1' }));
    fireEvent.click(screen.getByText('Only saved'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Applied' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Saved/ })).toBeNull());
    expect(screen.getByRole('button', { name: 'All 1' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('shows the error when the list cannot load', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('Close other Applykit tabs and try again');
    });
    render(<TrackerTab />);
    expect(await screen.findByText('Close other Applykit tabs and try again')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('open full page opens the tracker page', async () => {
    const create = vi.spyOn(browser.tabs, 'create').mockResolvedValue({} as never);
    render(<TrackerTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open full page' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0].url).toMatch(/\/tracker\.html$/);
  });
});
