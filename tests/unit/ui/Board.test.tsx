import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application, Status } from '../../../src/lib/types';
import { Board } from '../../../src/ui/full/Board';

const year = new Date().getFullYear();

function app(title: string, company: string, status: Status = 'Applied'): Application {
  return newApplication({ title, company, status }, '2026-12-01');
}

// Holds what dragstart sets so drop can read it back
function stubTransfer() {
  const data: Record<string, string> = {};
  return {
    setData: (type: string, value: string) => (data[type] = value),
    getData: (type: string) => data[type] ?? '',
    effectAllowed: 'all',
    dropEffect: 'none',
  };
}

function renderBoard(apps: Application[]) {
  const onMove = vi.fn();
  const onOpen = vi.fn();
  render(<Board apps={apps} onMove={onMove} onOpen={onOpen} />);
  return { onMove, onOpen };
}

describe('Board', () => {
  afterEach(cleanup);

  it('board puts cards in their columns with counts', () => {
    renderBoard([app('A1', 'Acme'), app('A2', 'Acme'), app('S1', 'Initech', 'Screening')]);
    expect(screen.getByRole('heading', { name: 'Applied 2' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Screening 1' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Saved 0' })).toBeTruthy();
    const saved = screen.getByRole('region', { name: 'Saved' });
    expect(within(saved).getByText('Save a posting from the side panel to keep it here until you apply.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Applied' })).getAllByRole('listitem')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: 'Screening' })).getByText('S1')).toBeTruthy();
  });

  it('card shows company, location, source, date and score', () => {
    renderBoard([
      {
        ...app('Engineer', 'Acme'),
        location: 'Boston',
        source: 'LinkedIn',
        statusDate: `${year}-11-23`,
        resume: { resumeId: 'r', name: 'Backend', score: 82 },
      },
      app('Plain', 'Initech'),
    ]);
    expect(screen.getByText('Acme, Boston')).toBeTruthy();
    expect(screen.getByText('LinkedIn')).toBeTruthy();
    expect(screen.getByText('Nov 23')).toBeTruthy();
    expect(screen.getByText('82%')).toBeTruthy();
    expect(screen.getByText('Initech')).toBeTruthy();
    expect(screen.getAllByText(/%$/)).toHaveLength(1);
  });

  it('closed column shows its hint', () => {
    renderBoard([]);
    const closed = screen.getByRole('region', { name: 'Closed' });
    expect(within(closed).getByText('Drop a card here to close it. Click a group to list it.')).toBeTruthy();
  });

  it('closed groups count and expand', () => {
    renderBoard([app('R1', 'Acme', 'Rejected'), app('R2', 'Acme', 'Rejected'), app('R3', 'Acme', 'Rejected')]);
    expect(screen.getByRole('heading', { name: 'Closed 3' })).toBeTruthy();
    const group = screen.getByRole('button', { name: 'Rejected 3' });
    expect(screen.queryByText('R1')).toBeNull();
    fireEvent.click(group);
    expect(group.getAttribute('aria-expanded')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Closed' })).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(group);
    expect(screen.queryByText('R1')).toBeNull();
  });

  it('dropping a card on a column moves it', () => {
    const moving = app('Mover', 'Acme');
    const { onMove } = renderBoard([moving]);
    const transfer = stubTransfer();
    fireEvent.dragStart(screen.getByText('Mover'), { dataTransfer: transfer });
    const target = screen.getByRole('region', { name: 'Interviewing' });
    const over = fireEvent.dragOver(target, { dataTransfer: transfer });
    expect(over).toBe(false);
    fireEvent.drop(target, { dataTransfer: transfer });
    expect(onMove).toHaveBeenCalledWith(moving, 'Interviewing');
  });

  it('dropping on the same column does nothing', () => {
    const { onMove } = renderBoard([app('Stayer', 'Acme')]);
    const transfer = stubTransfer();
    fireEvent.dragStart(screen.getByText('Stayer'), { dataTransfer: transfer });
    fireEvent.drop(screen.getByRole('region', { name: 'Applied' }), { dataTransfer: transfer });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('dropping on a closed group closes it', () => {
    const moving = app('Quiet one', 'Acme');
    const { onMove } = renderBoard([moving]);
    const transfer = stubTransfer();
    fireEvent.dragStart(screen.getByText('Quiet one'), { dataTransfer: transfer });
    fireEvent.drop(screen.getByRole('button', { name: 'Ghosted 0' }), { dataTransfer: transfer });
    expect(onMove).toHaveBeenCalledWith(moving, 'Ghosted');
  });

  it('dropping outside a target does nothing', () => {
    const { onMove } = renderBoard([app('Lost', 'Acme')]);
    const transfer = stubTransfer();
    fireEvent.dragStart(screen.getByText('Lost'), { dataTransfer: transfer });
    fireEvent.drop(screen.getByText('Drop a card here to close it. Click a group to list it.'), { dataTransfer: transfer });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('shows 50 then more', () => {
    renderBoard(Array.from({ length: 60 }, (_, i) => app(`Job ${i}`, 'Acme')));
    const applied = screen.getByRole('region', { name: 'Applied' });
    expect(within(applied).getAllByRole('listitem')).toHaveLength(50);
    fireEvent.click(within(applied).getByRole('button', { name: '10 more, newest first' }));
    expect(within(applied).getAllByRole('listitem')).toHaveLength(60);
  });

  it('clicking a card opens it', () => {
    const opened = app('Open me', 'Acme');
    const { onOpen } = renderBoard([opened]);
    fireEvent.click(screen.getByText('Open me'));
    expect(onOpen).toHaveBeenCalledWith(opened.id);
  });

  it('status colours', () => {
    renderBoard([app('Lost', 'Acme', 'Rejected'), app('Won', 'Initech', 'Offer')]);
    fireEvent.click(screen.getByRole('button', { name: 'Rejected 1' }));
    expect(screen.getByText('Lost').closest('button')?.classList.contains('status-rejected')).toBe(true);
    expect(screen.getByText('Won').closest('button')?.classList.contains('status-offer')).toBe(true);
  });
});
