import type { ActiveStatus, Application, ClosedStatus, Status } from '../types';

export const ACTIVE_STATUSES: readonly ActiveStatus[] = ['Saved', 'Applied', 'Screening', 'Interviewing', 'Offer'];
export const CLOSED_STATUSES: readonly ClosedStatus[] = ['Rejected', 'Ghosted', 'Withdrawn', 'Accepted'];
export const STATUSES: readonly Status[] = [...ACTIVE_STATUSES, ...CLOSED_STATUSES];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function statusClass(status: Status): string {
  return `status-${status.toLowerCase()}`;
}

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

export function todayIso(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export function formatShortDate(iso: string, now: Date = new Date()): string {
  const [year = 0, month = 1, day = 1] = iso.split('-').map(Number);
  const label = `${MONTHS[month - 1] ?? ''} ${day}`;
  return year === now.getFullYear() ? label : `${label}, ${year}`;
}

type NewApplicationFields = Pick<Application, 'title' | 'company'> &
  Partial<Omit<Application, 'id' | 'createdAt' | 'updatedAt'>>;

export function newApplication(fields: NewApplicationFields, today: string = todayIso()): Application {
  const status = fields.status ?? 'Saved';
  const now = Date.now();
  return {
    location: '',
    jobType: '',
    source: '',
    postingUrl: '',
    applicationUrl: '',
    archived: false,
    dateArchived: null,
    notes: '',
    posting: null,
    keywords: null,
    resume: null,
    answers: [],
    statusDate: today,
    history: [{ status, date: fields.statusDate ?? today }],
    ...fields,
    appliedDate: 'appliedDate' in fields ? (fields.appliedDate ?? null) : status === 'Saved' ? null : today,
    status,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
}

export function setStatus(app: Application, status: Status, today: string = todayIso()): Application {
  if (app.status === status) return app;
  return {
    ...app,
    status,
    statusDate: today,
    appliedDate: app.appliedDate ?? (status === 'Saved' ? null : today),
    history: [...app.history, { status, date: today }],
  };
}
