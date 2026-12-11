import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { listApplications, saveApplications } from '../../../src/lib/storage/applications';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application, Status } from '../../../src/lib/types';
import { FullPage } from '../../../src/ui/full/FullPage';

vi.mock('../../../src/lib/messaging', () => ({ send: vi.fn() }));

function app(title: string, company: string, status: Status = 'Applied'): Application {
  return newApplication({ title, company, status }, '2026-12-01');
}

function stubTransfer() {
  const data: Record<string, string> = {};
  return {
    setData: (type: string, value: string) => (data[type] = value),
    getData: (type: string) => data[type] ?? '',
  };
}

describe('FullPage', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('applykit');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });
  afterEach(cleanup);

  it('full page nav switches sections', async () => {
    render(<FullPage />);
    expect(screen.getByRole('tab', { name: 'Tracker' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('region', { name: 'Closed' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Resumes' }));
    expect(await screen.findByRole('heading', { name: 'Resumes' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Master' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
    expect(await screen.findByRole('heading', { name: 'Contact' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Master' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Endpoint' })).toBeTruthy();
  });

  it('search filters the board', async () => {
    await saveApplications([app('Engineer', 'Globex'), app('Designer', 'Globex', 'Screening'), app('Engineer', 'Acme')]);
    render(<FullPage />);
    await screen.findByText('Acme');
    fireEvent.change(screen.getByPlaceholderText('Search company or title'), { target: { value: 'glob' } });
    expect(screen.queryByText('Acme')).toBeNull();
    expect(screen.getAllByText('Globex')).toHaveLength(2);
  });

  it('table view hides the board until it exists', async () => {
    await saveApplications([app('Engineer', 'Acme')]);
    render(<FullPage />);
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('button', { name: 'Table' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Acme')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByText('Acme')).toBeTruthy();
  });

  it('a drop moves the job and saves it', async () => {
    await saveApplications([app('Mover', 'Acme')]);
    render(<FullPage />);
    const transfer = stubTransfer();
    fireEvent.dragStart(await screen.findByText('Mover'), { dataTransfer: transfer });
    fireEvent.drop(screen.getByRole('region', { name: 'Offer' }), { dataTransfer: transfer });
    await waitFor(async () => expect((await listApplications())[0]?.status).toBe('Offer'));
    expect(await within(screen.getByRole('region', { name: 'Offer' })).findByText('Mover')).toBeTruthy();
  });

  it('a card opens the drawer, and delete removes the job', async () => {
    await saveApplications([app('Engineer', 'Acme')]);
    render(<FullPage />);
    fireEvent.click(await screen.findByText('Engineer'));
    const drawer = screen.getByRole('complementary');
    expect(within(drawer).getByRole('heading', { name: 'Engineer' })).toBeTruthy();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await listApplications()).toHaveLength(0));
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
      expect(screen.queryByText('Engineer')).toBeNull();
    });
  });
});
