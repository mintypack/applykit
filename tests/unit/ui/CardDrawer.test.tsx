import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application } from '../../../src/lib/types';
import { CardDrawer } from '../../../src/ui/full/CardDrawer';

const CONFIRM = "Delete this job? This can't be undone.";

const year = new Date().getFullYear();

function app(fields: Partial<Application> = {}): Application {
  return { ...newApplication({ title: 'Engineer', company: 'Acme', status: 'Applied' }, `${year}-12-01`), ...fields };
}

function renderDrawer(shown: Application) {
  const onSave = vi.fn();
  const onDelete = vi.fn();
  const onClose = vi.fn();
  render(<CardDrawer app={shown} onSave={onSave} onDelete={onDelete} onClose={onClose} />);
  return { onSave, onDelete, onClose };
}

describe('CardDrawer', () => {
  afterEach(cleanup);

  it('drawer saves notes on blur and status on change', () => {
    const shown = app({ notes: 'Old' });
    const { onSave } = renderDrawer(shown);
    const notes = screen.getByLabelText('Notes');
    fireEvent.blur(notes);
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(notes, { target: { value: 'Onsite Dec 15' } });
    fireEvent.blur(notes);
    expect(onSave).toHaveBeenLastCalledWith({ ...shown, notes: 'Onsite Dec 15' });

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Screening' } });
    const moved = onSave.mock.lastCall?.[0] as Application;
    expect(moved.status).toBe('Screening');
    expect(moved.history.map((change) => change.status)).toEqual(['Applied', 'Screening']);
  });

  it('a status change keeps notes typed before it', () => {
    const shown = app({ notes: 'Old' });
    const { onSave } = renderDrawer(shown);
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Recruiter called' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Screening' } });
    const moved = onSave.mock.lastCall?.[0] as Application;
    expect(moved.status).toBe('Screening');
    expect(moved.notes).toBe('Recruiter called');
  });

  it('drawer dates line', () => {
    renderDrawer(app({ appliedDate: `${year}-11-23`, statusDate: `${year}-12-06` }));
    expect(screen.getByText('Applied Nov 23, moved Dec 6')).toBeTruthy();
  });

  it('dates line without a move or an applied date', () => {
    renderDrawer(app({ appliedDate: `${year}-11-23`, statusDate: `${year}-11-23` }));
    expect(screen.getByText('Applied Nov 23')).toBeTruthy();
    cleanup();
    renderDrawer(app({ status: 'Saved', appliedDate: null, statusDate: `${year}-11-20` }));
    expect(screen.getByText('Saved Nov 20')).toBeTruthy();
  });

  it('dates line for an imported closed entry without an applied date', () => {
    renderDrawer(app({ status: 'Rejected', appliedDate: null, statusDate: `${year}-12-03` }));
    expect(screen.getByText('Rejected Dec 3')).toBeTruthy();
    expect(screen.queryByText(/^Saved /)).toBeNull();
  });

  it('header, history and details', () => {
    renderDrawer(
      app({
        location: 'Boston',
        jobType: 'Full-time',
        postingUrl: 'https://acme.example/job',
        history: [
          { status: 'Applied', date: `${year}-11-23` },
          { status: 'Screening', date: `${year}-12-06` },
        ],
        resume: { resumeId: 'r', name: 'Backend', score: 82 },
      }),
    );
    expect(screen.getByRole('heading', { name: 'Engineer' })).toBeTruthy();
    expect(screen.getByText('Acme, Boston')).toBeTruthy();
    const history = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(history).toEqual(['Screening Dec 6', 'Applied Nov 23']);
    expect(screen.getByText('Full-time')).toBeTruthy();
    expect(screen.getByText('Backend 82%')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open' });
    expect(link.getAttribute('href')).toBe('https://acme.example/job');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.queryByText('Source')).toBeNull();
    expect(screen.queryByText('Application')).toBeNull();
  });

  it('answers you gave expand on view', () => {
    renderDrawer(
      app({
        answers: [
          { question: 'Why us?', answer: 'Good fit', at: 1 },
          { question: 'Start date?', answer: 'January', at: 2 },
        ],
      }),
    );
    expect(screen.queryByText('Why us?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '2 saved, view' }));
    expect(screen.getByText('Why us?')).toBeTruthy();
    expect(screen.getByText('January')).toBeTruthy();
  });

  it('hides answers when there are none', () => {
    renderDrawer(app());
    expect(screen.queryByText('Answers you gave')).toBeNull();
  });

  it('drawer delete asks first', () => {
    const shown = app();
    const { onDelete } = renderDrawer(shown);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText(CONFIRM)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(CONFIRM)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith(shown.id);
  });

  it('close calls onClose', () => {
    const { onClose } = renderDrawer(app());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
