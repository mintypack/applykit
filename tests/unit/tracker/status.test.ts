import { describe, expect, it } from 'vitest';
import { formatShortDate, newApplication, setStatus, statusClass, todayIso } from '../../../src/lib/tracker/status';

describe('status helpers', () => {
  it('todayIso uses the local date', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });

  it('formatShortDate drops the current year', () => {
    const now = new Date(2026, 11, 11);
    expect(formatShortDate('2026-12-03', now)).toBe('Dec 3');
    expect(formatShortDate('2025-11-21', now)).toBe('Nov 21, 2025');
  });

  it('newApplication starts Saved with one history entry', () => {
    const app = newApplication({ title: 'T', company: 'C' }, '2026-12-11');
    expect(app.status).toBe('Saved');
    expect(app.statusDate).toBe('2026-12-11');
    expect(app.history).toEqual([{ status: 'Saved', date: '2026-12-11' }]);
    expect(app.appliedDate).toBeNull();
    expect(app.answers).toEqual([]);
    expect(app.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('newApplication with another status starts there', () => {
    const app = newApplication({ title: 'T', company: 'C', status: 'Applied' }, '2026-12-11');
    expect(app.history).toEqual([{ status: 'Applied', date: '2026-12-11' }]);
    expect(app.appliedDate).toBe('2026-12-11');
    const kept = newApplication(
      { title: 'T', company: 'C', status: 'Applied', appliedDate: '2026-11-01', history: [{ status: 'Saved', date: '2026-10-30' }] },
      '2026-12-11',
    );
    expect(kept.appliedDate).toBe('2026-11-01');
    expect(kept.history).toEqual([{ status: 'Saved', date: '2026-10-30' }]);
  });

  it('newApplication keeps an explicit null applied date', () => {
    const explicit = newApplication({ title: 'T', company: 'C', status: 'Rejected', appliedDate: null }, '2026-12-11');
    expect(explicit.appliedDate).toBeNull();
    const missing = newApplication({ title: 'T', company: 'C', status: 'Rejected' }, '2026-12-11');
    expect(missing.appliedDate).toBe('2026-12-11');
  });

  it('setStatus records history and the applied date', () => {
    const saved = newApplication({ title: 'T', company: 'C' }, '2026-12-11');
    const applied = setStatus(saved, 'Applied', '2026-12-12');
    expect(applied.status).toBe('Applied');
    expect(applied.statusDate).toBe('2026-12-12');
    expect(applied.appliedDate).toBe('2026-12-12');
    expect(applied.history).toHaveLength(2);
    expect(saved.history).toHaveLength(1);
    const rejected = setStatus(applied, 'Rejected', '2026-12-20');
    expect(rejected.appliedDate).toBe('2026-12-12');
  });

  it('setStatus to the same status changes nothing', () => {
    const app = newApplication({ title: 'T', company: 'C' }, '2026-12-11');
    expect(setStatus(app, 'Saved', '2026-12-15')).toEqual(app);
  });

  it('moving to Interviewing from Saved also sets the applied date', () => {
    const app = newApplication({ title: 'T', company: 'C' }, '2026-12-11');
    expect(setStatus(app, 'Interviewing', '2026-12-14').appliedDate).toBe('2026-12-14');
  });
  it('statusClass lowercases the status', () => {
    expect(statusClass('Interviewing')).toBe('status-interviewing');
  });
});
