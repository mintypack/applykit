import 'fake-indexeddb/auto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../../../src/lib/tracker/csv';
import { listApplications } from '../../../src/lib/storage/applications';
import { SIMPLIFY_COLUMNS, applicationsToCsv, importSimplify, planEdits, planImport } from '../../../src/lib/tracker/simplify';
import { newApplication } from '../../../src/lib/tracker/status';
import type { Application } from '../../../src/lib/types';

type Row = Record<string, string>;

const OWNER_CSV = resolve(__dirname, '../../../Simplify_Tracked_Jobs_2026-12-10.csv');
const TODAY = '2026-12-11';
const WORKDAY_URL = 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Chicago-IL/Software-Engineer_R123';

function row(fields: Row = {}): Row {
  return {
    'Job Title': 'Software Engineer',
    'Company Name': 'Acme',
    Location: 'Chicago, IL, USA',
    'Job URL': 'https://simplify.jobs/jobs/click/abc',
    'Applied Date': '2026-11-02',
    Status: 'APPLIED',
    'Status Date': '2026-11-02',
    Archived: 'No',
    'Date Archived': 'N/A',
    Notes: '',
    job_type: 'Full-time',
    ...fields,
  };
}

function csv(rows: Row[], columns: readonly string[] = SIMPLIFY_COLUMNS): string {
  return toCsv([[...columns], ...rows.map((fields) => columns.map((column) => fields[column] ?? ''))]);
}

function plan(rows: Row[], existing: Application[] = []) {
  return planImport(csv(rows), existing, TODAY);
}

describe('planImport', () => {
  it('imports a row', () => {
    const result = plan([
      row({
        'Job Title': 'Software Engineer, Backend',
        Status: 'REJECTED',
        'Status Date': '2026-11-20',
      }),
    ]);
    expect(result.add).toHaveLength(1);
    expect(result.add[0]).toMatchObject({
      title: 'Software Engineer, Backend',
      company: 'Acme',
      location: 'Chicago, IL, USA',
      postingUrl: 'https://simplify.jobs/jobs/click/abc',
      status: 'Rejected',
      statusDate: '2026-11-20',
      appliedDate: '2026-11-02',
      source: 'Simplify',
      archived: false,
      dateArchived: null,
      jobType: 'Full-time',
      notes: '',
    });
    expect(result).toMatchObject({ update: [], unchanged: 0, skipped: 0, unknownStatuses: [] });
  });

  it('reimport changes nothing', () => {
    const text = csv([
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a' }),
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/b', Status: 'REJECTED', 'Status Date': '2026-11-20' }),
      row({ 'Job Title': 'Data Engineer', 'Company Name': 'Globex', 'Job URL': 'N/A' }),
    ]);
    const first = planImport(text, [], TODAY);
    expect(first.add).toHaveLength(3);
    const second = planImport(text, first.add, TODAY);
    expect(second).toMatchObject({ add: [], update: [], unchanged: 3 });
  });

  it('newer status date updates', () => {
    const existing = newApplication(
      { title: 'Software Engineer', company: 'Acme', status: 'Applied', postingUrl: 'https://simplify.jobs/jobs/click/abc' },
      '2026-11-02',
    );
    const result = plan([row({ Status: 'REJECTED', 'Status Date': '2026-11-20' })], [existing]);
    expect(result.add).toEqual([]);
    expect(result.update).toHaveLength(1);
    expect(result.update[0]?.id).toBe(existing.id);
    expect(result.update[0]?.status).toBe('Rejected');
    expect(result.update[0]?.statusDate).toBe('2026-11-20');
    expect(result.update[0]?.history).toEqual([
      { status: 'Applied', date: '2026-11-02' },
      { status: 'Rejected', date: '2026-11-20' },
    ]);
  });

  it('reimport after Save as applied adds nothing', () => {
    const existing = newApplication(
      {
        title: 'Software Engineer - Backend',
        company: 'Acme',
        status: 'Applied',
        appliedDate: '2026-11-02',
        postingUrl: WORKDAY_URL,
      },
      '2026-11-02',
    );
    const result = plan(
      [
        row({
          'Job Title': 'Software Engineer, Backend',
          'Company Name': 'Acme Inc.',
          'Job URL': 'https://simplify.jobs/jobs/click/zzz',
          Status: 'REJECTED',
          'Status Date': '2026-11-20',
        }),
      ],
      [existing],
    );
    expect(result.add).toEqual([]);
    expect(result.update).toHaveLength(1);
    expect(result.update[0]).toMatchObject({
      id: existing.id,
      status: 'Rejected',
      postingUrl: WORKDAY_URL,
      title: 'Software Engineer - Backend',
      company: 'Acme',
    });
  });

  it('never moves back from Interviewing', () => {
    const existing = newApplication(
      {
        title: 'Software Engineer',
        company: 'Acme',
        status: 'Interviewing',
        appliedDate: '2026-11-02',
        postingUrl: 'https://simplify.jobs/jobs/click/abc',
        history: [
          { status: 'Applied', date: '2026-11-02' },
          { status: 'Interviewing', date: '2026-11-10' },
        ],
      },
      '2026-11-10',
    );
    const result = plan([row({ Status: 'APPLIED', 'Status Date': '2026-11-20' })], [existing]);
    expect(result.update).toHaveLength(1);
    expect(result.update[0]?.statusDate).toBe('2026-11-20');
    expect(result.update[0]?.status).toBe('Interviewing');
    expect(result.update[0]?.history).toEqual(existing.history);
  });

  it('same status newer date adds no history', () => {
    const existing = newApplication(
      { title: 'Software Engineer', company: 'Acme', status: 'Applied', postingUrl: 'https://simplify.jobs/jobs/click/abc' },
      '2026-11-02',
    );
    const result = plan(
      [row({ Status: 'APPLIED', 'Status Date': '2026-11-05', Archived: 'Yes', 'Date Archived': '2026-11-06' })],
      [existing],
    );
    expect(result.update).toHaveLength(1);
    expect(result.update[0]).toMatchObject({
      status: 'Applied',
      statusDate: '2026-11-05',
      archived: true,
      dateArchived: '2026-11-06',
    });
    expect(result.update[0]?.history).toEqual(existing.history);
  });

  it('rejected row keeps its applied step', () => {
    const result = plan([row({ Status: 'REJECTED', 'Status Date': '2026-11-20' })]);
    expect(result.add[0]?.history).toEqual([
      { status: 'Applied', date: '2026-11-02' },
      { status: 'Rejected', date: '2026-11-20' },
    ]);
  });

  it('older status date leaves the entry alone', () => {
    const existing = newApplication(
      {
        title: 'Software Engineer',
        company: 'Acme',
        status: 'Interviewing',
        appliedDate: '2026-11-02',
        postingUrl: 'https://simplify.jobs/jobs/click/abc',
      },
      '2026-12-01',
    );
    const result = plan([row({ Status: 'APPLIED', 'Status Date': '2026-11-02' })], [existing]);
    expect(result).toMatchObject({ add: [], update: [], unchanged: 1 });
  });

  it('N/A urls match on company title and date', () => {
    const text = csv([
      row({ 'Job Title': 'Backend Engineer', 'Job URL': 'N/A' }),
      row({ 'Job Title': 'Frontend Engineer', 'Job URL': 'N/A' }),
      row({ 'Job Title': 'Data Engineer', 'Job URL': '' }),
    ]);
    const first = planImport(text, [], TODAY);
    expect(first.add).toHaveLength(3);
    expect(first.add.every((app) => app.postingUrl === '' && app.source === '')).toBe(true);
    const second = planImport(text, first.add, TODAY);
    expect(second).toMatchObject({ add: [], update: [], unchanged: 3 });
  });

  it('same company, title and date under different URLs stay separate', () => {
    const text = csv([
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a1' }),
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a2' }),
    ]);
    const first = planImport(text, [], TODAY);
    expect(first.add).toHaveLength(2);
    const second = planImport(text, first.add, TODAY);
    expect(second).toMatchObject({ add: [], update: [], unchanged: 2 });
  });

  it('two such rows against one entry saved through Applykit', () => {
    const entry = newApplication(
      { title: 'Software Engineer', company: 'Acme', status: 'Applied', appliedDate: '2026-11-02', postingUrl: WORKDAY_URL },
      '2026-11-02',
    );
    const text = csv([
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a1' }),
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a2' }),
    ]);
    const first = planImport(text, [entry], TODAY);
    expect(first.add).toHaveLength(1);
    expect(first.add[0]?.postingUrl).toBe('https://simplify.jobs/jobs/click/a2');
    expect(first).toMatchObject({ update: [], unchanged: 1 });
    const second = planImport(text, [entry, ...first.add], TODAY);
    expect(second).toMatchObject({ add: [], update: [], unchanged: 2 });
  });

  it('duplicate rows in one file add once', () => {
    const result = plan([
      row({ Status: 'APPLIED', 'Status Date': '2026-11-02' }),
      row({ Status: 'REJECTED', 'Status Date': '2026-11-20' }),
    ]);
    expect(result.add).toHaveLength(1);
    expect(result.add[0]).toMatchObject({ status: 'Rejected', statusDate: '2026-11-20' });
    expect(result.add[0]?.history).toHaveLength(2);
    expect(result).toMatchObject({ update: [], unchanged: 1 });

    const sameDate = plan([
      row({ Status: 'APPLIED', 'Status Date': '2026-11-02' }),
      row({ Status: 'REJECTED', 'Status Date': '2026-11-02' }),
    ]);
    expect(sameDate.add).toHaveLength(1);
    expect(sameDate.add[0]?.status).toBe('Applied');
    expect(sameDate.unchanged).toBe(1);
  });

  it('same status date counts as unchanged', () => {
    const existing = newApplication(
      { title: 'Software Engineer', company: 'Acme', status: 'Applied', postingUrl: 'https://simplify.jobs/jobs/click/abc' },
      '2026-11-02',
    );
    const result = plan([row({ Status: 'REJECTED', 'Status Date': '2026-11-02' })], [existing]);
    expect(result).toMatchObject({ add: [], update: [], unchanged: 1 });
  });

  it('unknown status imports as Applied and is reported', () => {
    const result = plan([
      row({ Status: 'OA SENT', 'Job URL': 'https://simplify.jobs/jobs/click/a1' }),
      row({ Status: 'OA SENT', 'Job URL': 'https://simplify.jobs/jobs/click/a2' }),
    ]);
    expect(result.add[0]?.status).toBe('Applied');
    expect(result.unknownStatuses).toEqual(['OA SENT']);
  });

  it('skips rows with no title and no company', () => {
    const result = plan([row(), row({ 'Job Title': '', 'Company Name': '', 'Job URL': 'N/A' })]);
    expect(result.add).toHaveLength(1);
    expect(result.skipped).toBe(1);
  });

  it('missing column is named', () => {
    const columns = SIMPLIFY_COLUMNS.filter((column) => column !== 'job_type');
    expect(() => planImport(csv([row()], columns), [], TODAY)).toThrow(
      new Error("This isn't a Simplify export: missing column job_type"),
    );
  });

  it('falls back to Applied Date, then today, for the status date', () => {
    const result = plan([
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a1', 'Status Date': '' }),
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a2', 'Status Date': '', 'Applied Date': 'N/A', Status: 'SAVED' }),
    ]);
    expect(result.add[0]?.statusDate).toBe('2026-11-02');
    expect(result.add[1]?.statusDate).toBe(TODAY);
    expect(result.add[1]?.appliedDate).toBeNull();
    expect(result.add[1]?.history).toEqual([{ status: 'Saved', date: TODAY }]);
  });
});

describe('importSimplify', () => {
  it('saves the plan to the store', async () => {
    const text = csv([
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a1' }),
      row({ 'Job URL': 'https://simplify.jobs/jobs/click/a2', Status: 'REJECTED', 'Status Date': '2026-11-20' }),
    ]);
    const first = await importSimplify(text);
    expect(first.add).toHaveLength(2);
    expect(await listApplications()).toHaveLength(2);
    const second = await importSimplify(text);
    expect(second).toMatchObject({ add: [], update: [], unchanged: 2 });
    expect(await listApplications()).toHaveLength(2);
  });
});

describe('applicationsToCsv', () => {
  it('exports the 11 columns', () => {
    const app = newApplication({ title: 'T', company: 'C' }, TODAY);
    expect(applicationsToCsv([app])).toBe(`${SIMPLIFY_COLUMNS.join(',')}\r\nT,C,,N/A,N/A,SAVED,2026-12-11,No,N/A,,\r\n`);
  });

  it('export round trips through import', () => {
    const apps = [
      newApplication({ title: 'T', company: 'C' }, TODAY),
      newApplication(
        {
          title: 'Software Engineer, Backend',
          company: 'Acme',
          location: 'Chicago, IL, USA',
          status: 'Rejected',
          appliedDate: '2026-11-02',
          statusDate: '2026-11-20',
          postingUrl: 'https://simplify.jobs/jobs/click/abc',
          archived: true,
          dateArchived: '2026-11-21',
          notes: 'Said "no", politely',
        },
        '2026-11-20',
      ),
      newApplication(
        {
          title: 'Data Engineer',
          company: 'Globex',
          status: 'Interviewing',
          appliedDate: '2026-11-05',
          statusDate: '2026-11-12',
          applicationUrl: 'https://boards.greenhouse.io/globex/jobs/42',
        },
        '2026-11-12',
      ),
    ];
    const result = planImport(applicationsToCsv(apps), apps, TODAY);
    expect(result).toMatchObject({ add: [], update: [], unchanged: 3, skipped: 0, unknownStatuses: [] });
  });
});

describe("the owner's export", () => {
  it.skipIf(!existsSync(OWNER_CSV))('imports 448 jobs once', () => {
    const text = readFileSync(OWNER_CSV, 'utf8');
    const first = planImport(text, [], TODAY);
    expect(first.add.length).toBe(448);
    expect(first.add.filter((app) => app.status === 'Applied').length).toBe(223);
    expect(first.add.filter((app) => app.status === 'Rejected').length).toBe(225);
    const second = planImport(text, first.add, TODAY);
    expect(second.add.length).toBe(0);
    expect(second.update.length).toBe(0);
    expect(second.unchanged).toBe(448);
    expect(parseCsv(applicationsToCsv(first.add)).length).toBe(449);
  });
});

describe('planEdits', () => {
  const entry = (fields: Partial<Application> = {}): Application =>
    newApplication(
      { title: 'Software Engineer', company: 'Acme', postingUrl: 'https://jobs.example.com/1', status: 'Applied', statusDate: '2026-11-02', appliedDate: '2026-11-02', ...fields },
      '2026-11-02',
    );
  const edited = (app: Application, change: Row): Row => {
    const [header = [], cells = []] = parseCsv(applicationsToCsv([app]));
    return { ...Object.fromEntries(header.map((column, i) => [column, cells[i] ?? ''])), ...change };
  };
  const edits = (rows: Row[], existing: Application[]) => planEdits(csv(rows), existing, TODAY);

  it('an unedited export changes nothing', () => {
    const apps = [entry({ notes: 'one\ntwo' }), entry({ postingUrl: '', status: 'Rejected' })];
    expect(planEdits(applicationsToCsv(apps), apps, TODAY)).toEqual({ changes: [], unchanged: 2, unmatched: 0, unknownStatuses: [] });
  });

  it('a new status with the date left alone is dated today', () => {
    const app = entry();
    const [change] = edits([edited(app, { Status: 'GHOSTED' })], [app]).changes;
    expect(change?.before).toEqual(app);
    expect(change?.after).toMatchObject({ id: app.id, status: 'Ghosted', statusDate: TODAY, appliedDate: '2026-11-02' });
    expect(change?.after.history).toEqual([...app.history, { status: 'Ghosted', date: TODAY }]);
  });

  it('applies when the entry is already dated today', () => {
    const app = entry({ statusDate: TODAY });
    expect(edits([edited(app, { Status: 'GHOSTED' })], [app]).changes).toHaveLength(1);
  });

  it('keeps a newer date from the file, but not an older, future or unreadable one', () => {
    const app = entry();
    const dateFor = (date: string) => edits([edited(app, { Status: 'GHOSTED', 'Status Date': date })], [app]).changes[0]?.after.statusDate;
    expect(dateFor('2026-12-01')).toBe('2026-12-01');
    for (const date of ['2026-10-01', '2027-01-01', '12/1/2026', '2026-11-31', 'N/A']) expect(dateFor(date), date).toBe(TODAY);
  });

  it('moves back from Interviewing when the file says so', () => {
    const app = entry({ status: 'Interviewing' });
    expect(edits([edited(app, { Status: 'APPLIED' })], [app]).changes[0]?.after.status).toBe('Applied');
  });

  it('a notes edit keeps the status, its date and its history', () => {
    const app = entry({ notes: 'old' });
    const [change] = edits([edited(app, { Notes: 'new' })], [app]).changes;
    expect(change?.after).toEqual({ ...app, notes: 'new' });
  });

  it('line endings alone are not a notes edit', () => {
    const app = entry({ notes: 'one\ntwo' });
    expect(edits([edited(app, { Notes: 'one\r\ntwo' })], [app]).changes).toEqual([]);
  });

  it('an unknown or empty status is left alone, and an unknown one is reported', () => {
    const a = entry();
    const b = entry({ postingUrl: 'https://jobs.example.com/2' });
    const result = edits([edited(a, { Status: 'GHOSTD' }), edited(b, { Status: '' })], [a, b]);
    expect(result).toEqual({ changes: [], unchanged: 2, unmatched: 0, unknownStatuses: ['GHOSTD'] });
  });

  it('a row that matches no job is counted, not added', () => {
    const result = edits([row({ 'Job URL': 'https://jobs.example.com/99' })], [entry()]);
    expect(result).toMatchObject({ changes: [], unmatched: 1 });
  });

  it('jobs sharing a URL each take their own row', () => {
    const a = entry({ title: 'Engineer' });
    const b = entry({ title: 'Designer' });
    const result = edits([edited(b, { Status: 'REJECTED' }), edited(a, {})], [a, b]);
    expect(result.changes.map((change) => change.after.id)).toEqual([b.id]);
    expect(result.unchanged).toBe(1);
  });
});
