import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application, Status } from '../../../src/lib/types';
import { Table } from '../../../src/ui/full/Table';

function app(title: string, company: string, extra: Partial<Application> = {}, status: Status = 'Applied'): Application {
  return newApplication({ title, company, status, appliedDate: '2026-12-01', ...extra }, '2026-12-01');
}

function renderTable(apps: Application[]) {
  const onOpen = vi.fn();
  const onMoveMany = vi.fn();
  render(<Table apps={apps} onOpen={onOpen} onMoveMany={onMoveMany} />);
  return { onOpen, onMoveMany };
}

// Titles in the order the rows are shown
function titles(): string[] {
  return screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[1]?.textContent ?? '');
}

describe('Table', () => {
  afterEach(cleanup);

  it('sorts by applied date newest first by default, empty last', () => {
    renderTable([
      app('Old', 'A', { appliedDate: '2026-11-01' }),
      app('None', 'B', { appliedDate: null }),
      app('New', 'C', { appliedDate: '2026-12-05' }),
    ]);
    expect(titles()).toEqual(['New', 'Old', 'None']);
    expect(screen.getByText('Sorted by applied date')).toBeTruthy();
  });

  it('clicking a header sorts and reverses', () => {
    renderTable([app('One', 'Beta'), app('Two', 'Alpha'), app('Three', 'Gamma')]);
    fireEvent.click(screen.getByRole('button', { name: 'Company' }));
    expect(titles()).toEqual(['Two', 'One', 'Three']);
    fireEvent.click(screen.getByRole('button', { name: 'Company' }));
    expect(titles()).toEqual(['Three', 'One', 'Two']);
  });

  it('status sorts by board order', () => {
    renderTable([app('R', 'A', {}, 'Rejected'), app('P', 'A', {}, 'Applied'), app('S', 'A', {}, 'Saved')]);
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(titles()).toEqual(['S', 'P', 'R']);
  });

  it('score sorts with empty last', () => {
    const scored = (score: number) => ({ resume: { resumeId: 'r', name: 'R', score } });
    renderTable([app('Forty', 'A', scored(40)), app('Empty', 'A'), app('Eighty', 'A', scored(80))]);
    fireEvent.click(screen.getByRole('button', { name: 'Score' }));
    fireEvent.click(screen.getByRole('button', { name: 'Score' }));
    expect(titles()).toEqual(['Eighty', 'Forty', 'Empty']);
    expect(screen.getByText('80%')).toBeTruthy();
  });

  it('selecting rows and moving them', () => {
    const apps = [app('One', 'A'), app('Two', 'B'), app('Three', 'C')];
    const { onMoveMany } = renderTable(apps);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select One' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Three' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Move to' }), { target: { value: 'Rejected' } });
    expect(onMoveMany).toHaveBeenCalledTimes(1);
    const [moved, status] = onMoveMany.mock.calls[0] as [Application[], Status];
    expect(moved.map((entry) => entry.title).sort()).toEqual(['One', 'Three']);
    expect(status).toBe('Rejected');
    expect(screen.queryByText('2 selected')).toBeNull();
  });

  it('select all selects only the rows shown', () => {
    const apps = [app('One', 'A'), app('Two', 'B')];
    const { rerender } = render(<Table apps={apps} onOpen={vi.fn()} onMoveMany={vi.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    rerender(<Table apps={apps.slice(0, 1)} onOpen={vi.fn()} onMoveMany={vi.fn()} />);
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.queryByText('1 selected')).toBeNull();
  });

  it('clicking a row opens it, but its checkbox does not', () => {
    const apps = [app('One', 'A')];
    const { onOpen } = renderTable(apps);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select One' }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('One'));
    expect(onOpen).toHaveBeenCalledWith(apps[0]?.id);
  });
});
