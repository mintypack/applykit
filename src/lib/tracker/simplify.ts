import { listApplications, saveApplications } from '../storage/applications';
import type { Application, Status } from '../types';
import { parseCsv, toCsv } from './csv';
import { jobKey, sameJobText, sourceOf, urlMatches } from './identity';
import { STATUSES, newApplication, setStatus, todayIso } from './status';

export const SIMPLIFY_COLUMNS: readonly string[] = [
  'Job Title',
  'Company Name',
  'Location',
  'Job URL',
  'Applied Date',
  'Status',
  'Status Date',
  'Archived',
  'Date Archived',
  'Notes',
  'job_type',
];

export interface ImportPlan {
  add: Application[];
  update: Application[];
  unchanged: number;
  skipped: number;
  unknownStatuses: string[];
}

interface SimplifyRow {
  title: string;
  company: string;
  location: string;
  postingUrl: string;
  key: string | null;
  appliedDate: string | null;
  status: Status;
  rawStatus: string;
  known: boolean;
  statusDate: string;
  archived: boolean;
  dateArchived: string | null;
  notes: string;
  jobType: string;
}

const PAST_APPLIED: readonly Status[] = ['Screening', 'Interviewing', 'Offer'];

// Empty cells and Simplify's N/A both mean no value
function valueOf(cell: string): string | null {
  const trimmed = cell.trim();
  return trimmed === '' || trimmed === 'N/A' ? null : trimmed;
}

function readRows(text: string): string[][] {
  const [header = [], ...rows] = parseCsv(text);
  const indexes = SIMPLIFY_COLUMNS.map((column) => {
    const index = header.indexOf(column);
    if (index === -1) throw new Error(`This isn't a Simplify export: missing column ${column}`);
    return index;
  });
  return rows.map((row) => indexes.map((index) => row[index] ?? ''));
}

function toSimplifyRow(cells: string[], today: string): SimplifyRow {
  const [title = '', company = '', location = '', url = '', applied = '', rawStatus = '', statusDay = '', archived = '', archivedDay = '', notes = '', jobType = ''] =
    cells;
  const lower = rawStatus.trim().toLowerCase();
  const matched = STATUSES.find((status) => status.toLowerCase() === lower);
  const postingUrl = valueOf(url) ?? '';
  const appliedDate = valueOf(applied);
  return {
    title,
    company,
    location,
    postingUrl,
    key: postingUrl === '' ? null : jobKey(postingUrl),
    appliedDate,
    status: matched ?? 'Applied',
    rawStatus,
    known: matched !== undefined,
    statusDate: valueOf(statusDay) ?? appliedDate ?? today,
    archived: archived.trim() === 'Yes',
    dateArchived: valueOf(archivedDay),
    notes,
    jobType,
  };
}

function rowToApplication(row: SimplifyRow, today: string): Application {
  const history =
    row.appliedDate !== null && row.status !== 'Applied' && row.status !== 'Saved'
      ? [
          { status: 'Applied' as const, date: row.appliedDate },
          { status: row.status, date: row.statusDate },
        ]
      : [{ status: row.status, date: row.statusDate }];
  return newApplication(
    {
      title: row.title,
      company: row.company,
      location: row.location,
      jobType: row.jobType,
      notes: row.notes,
      postingUrl: row.postingUrl,
      source: sourceOf(row.postingUrl),
      status: row.status,
      statusDate: row.statusDate,
      appliedDate: row.appliedDate,
      archived: row.archived,
      dateArchived: row.dateArchived,
      history,
    },
    today,
  );
}

// The entry after a row with a strictly newer Status Date, or null when the row is not newer
function applyRow(entry: Application, row: SimplifyRow): Application | null {
  if (row.statusDate <= entry.statusDate) return null;
  const dates = { statusDate: row.statusDate, archived: row.archived, dateArchived: row.dateArchived };
  const movesBack = PAST_APPLIED.includes(entry.status) && (row.status === 'Applied' || row.status === 'Saved');
  if (row.status === entry.status || movesBack) return { ...entry, ...dates };
  return {
    ...entry,
    ...dates,
    status: row.status,
    appliedDate: entry.appliedDate ?? row.appliedDate,
    history: [...entry.history, { status: row.status, date: row.statusDate }],
  };
}

function sameJob(entry: Application, row: SimplifyRow): boolean {
  return (
    sameJobText(entry.title, row.title) &&
    sameJobText(entry.company, row.company) &&
    entry.appliedDate === row.appliedDate
  );
}

export function planImport(text: string, existing: Application[], today: string = todayIso()): ImportPlan {
  const rows: SimplifyRow[] = [];
  let skipped = 0;
  for (const cells of readRows(text)) {
    const row = toSimplifyRow(cells, today);
    if (row.title.trim() === '' && row.company.trim() === '') skipped++;
    else rows.push(row);
  }

  const existingIds = new Set(existing.map((entry) => entry.id));
  const matchedByUrl = new Set(
    existing.filter((entry) => rows.some((row) => urlMatches(entry, row.key))).map((entry) => entry.id),
  );
  const claimedByFallback = new Set<string>();

  // Current state of every entry, existing and added in this run, in match order
  const entries: Application[] = [...existing];
  const added = new Set<string>();
  const updated = new Set<string>();
  const unknownStatuses: string[] = [];
  let unchanged = 0;

  for (const row of rows) {
    if (!row.known && row.rawStatus.trim() !== '' && !unknownStatuses.includes(row.rawStatus)) {
      unknownStatuses.push(row.rawStatus);
    }

    let index = entries.findIndex((entry) => urlMatches(entry, row.key));
    if (index === -1 && row.key === null) index = entries.findIndex((entry) => sameJob(entry, row));
    if (index === -1 && row.key !== null) {
      index = entries.findIndex(
        (entry) =>
          existingIds.has(entry.id) &&
          !matchedByUrl.has(entry.id) &&
          !claimedByFallback.has(entry.id) &&
          sameJob(entry, row),
      );
      const claimed = entries[index];
      if (claimed !== undefined) claimedByFallback.add(claimed.id);
    }

    const entry = entries[index];
    if (entry === undefined) {
      const app = rowToApplication(row, today);
      entries.push(app);
      added.add(app.id);
      continue;
    }

    const next = applyRow(entry, row);
    if (next !== null) entries[index] = next;
    if (next !== null && !added.has(entry.id)) updated.add(entry.id);
    else unchanged++;
  }

  return {
    add: entries.filter((entry) => added.has(entry.id)),
    update: entries.filter((entry) => updated.has(entry.id)),
    unchanged,
    skipped,
    unknownStatuses,
  };
}

export async function importSimplify(text: string): Promise<ImportPlan> {
  const plan = planImport(text, await listApplications());
  const changed = [...plan.add, ...plan.update];
  if (changed.length > 0) await saveApplications(changed);
  return plan;
}

export interface EditChange {
  before: Application;
  after: Application;
}

export interface EditPlan {
  changes: EditChange[];
  unchanged: number;
  unmatched: number;
  unknownStatuses: string[];
}

function isIsoDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

// The entry an edited row is about: by url, or by title, company and applied date when the row has none.
// Among entries sharing a url, the one with the row's own title, company and date comes first.
function editedEntry(entries: Application[], row: SimplifyRow): Application | undefined {
  const exact = entries.filter((entry) => sameJob(entry, row));
  if (row.key === null) return exact[0];
  return exact.find((entry) => urlMatches(entry, row.key)) ?? entries.find((entry) => urlMatches(entry, row.key));
}

// The entry with the row's status and notes. A status date that is not newer, or not a past day, becomes today.
function editEntry(entry: Application, row: SimplifyRow, today: string): Application {
  const usesRowDate = isIsoDay(row.statusDate) && row.statusDate > entry.statusDate && row.statusDate <= today;
  const moved = row.known ? setStatus(entry, row.status, usesRowDate ? row.statusDate : today) : entry;
  const notes = row.notes.replace(/\r\n/g, '\n');
  return notes === entry.notes.replace(/\r\n/g, '\n') ? moved : { ...moved, notes };
}

// What a hand-edited export changes: the file's statuses and notes win over the tracker's, and no job is added
export function planEdits(text: string, existing: Application[], today: string = todayIso()): EditPlan {
  const plan: EditPlan = { changes: [], unchanged: 0, unmatched: 0, unknownStatuses: [] };
  const remaining = [...existing];
  for (const cells of readRows(text)) {
    const row = toSimplifyRow(cells, today);
    if (!row.known && row.rawStatus.trim() !== '' && !plan.unknownStatuses.includes(row.rawStatus)) {
      plan.unknownStatuses.push(row.rawStatus);
    }
    const before = editedEntry(remaining, row);
    if (before === undefined) {
      plan.unmatched++;
      continue;
    }
    remaining.splice(remaining.indexOf(before), 1);
    const after = editEntry(before, row, today);
    if (after === before) plan.unchanged++;
    else plan.changes.push({ before, after });
  }
  return plan;
}

export function applicationsToCsv(apps: Application[]): string {
  const rows = apps.map((app) => [
    app.title,
    app.company,
    app.location,
    app.postingUrl || app.applicationUrl || 'N/A',
    app.appliedDate ?? 'N/A',
    app.status.toUpperCase(),
    app.statusDate,
    app.archived ? 'Yes' : 'No',
    app.dateArchived ?? 'N/A',
    app.notes,
    app.jobType,
  ]);
  return toCsv([[...SIMPLIFY_COLUMNS], ...rows]);
}
