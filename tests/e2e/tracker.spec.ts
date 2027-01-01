import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { minimalPdf } from '../helpers/minimalPdf';
import { SIMPLIFY_COLUMNS } from '../../src/lib/tracker/simplify';
import { parseCsv, toCsv } from '../../src/lib/tracker/csv';

const OUT_DIR = path.resolve('test-results');

// Invented rows: title, company, status
const JOBS: [string, string, string][] = [
  ['Compiler Engineer', 'Initech', 'APPLIED'],
  ['Platform Engineer', 'Hooli', 'APPLIED'],
  ['Data Engineer', 'Globex', 'APPLIED'],
  ['Site Reliability Engineer', 'Umbrella', 'REJECTED'],
  ['Backend Engineer', 'Soylent', 'INTERVIEWING'],
];

let context: BrowserContext;
let extensionId: string;

test.describe.configure({ mode: 'serial' });

// Playwright requires the fixtures argument to be destructured
// eslint-disable-next-line no-empty-pattern
test.beforeAll(async ({}, testInfo) => {
  const extensionPath = testInfo.config.metadata.extensionPath as string;
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(worker.url()).host;
  fs.mkdirSync(OUT_DIR, { recursive: true });
});

test.afterAll(async () => {
  await context.close();
});

function writeCsv(): string {
  const rows = JOBS.map(([title, company, status], i) => [
    title,
    company,
    'Remote',
    `https://jobs.example.com/${i}`,
    '2026-12-01',
    status,
    '2026-12-02',
    'No',
    'N/A',
    '',
    'Full-time',
  ]);
  const file = path.join(OUT_DIR, 'tracker-e2e.csv');
  fs.writeFileSync(file, toCsv([[...SIMPLIFY_COLUMNS], ...rows]));
  return file;
}

// Opens the full page after emptying the applications and resumes stores
async function openCleanTracker(): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/tracker.html`);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('applykit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['applications', 'resumes', 'resumePdfs'], 'readwrite');
          tx.objectStore('applications').clear();
          tx.objectStore('resumes').clear();
          tx.objectStore('resumePdfs').clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  return page;
}

async function importJobs(page: Page): Promise<void> {
  await page.getByText('Import Simplify CSV').locator('input[type=file]').setInputFiles(writeCsv());
  await expect(page.getByText('Added 5')).toBeVisible();
}

test('imports a CSV, moves a card, and the move survives a reload', async () => {
  const page = await openCleanTracker();
  await importJobs(page);
  await expect(page.getByRole('heading', { name: 'Applied 3' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Interviewing 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rejected 1' })).toBeVisible();

  await page
    .getByRole('button', { name: /Compiler Engineer/ })
    .dragTo(page.getByRole('region', { name: 'Screening' }));
  await expect(page.getByRole('heading', { name: 'Screening 1' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Screening 1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Applied 2' })).toBeVisible();
  await page.close();
});

test('export downloads the same rows', async () => {
  const page = await openCleanTracker();
  await importJobs(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await (await download).path();
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  expect(rows).toHaveLength(6);
  expect(rows[0]).toEqual([...SIMPLIFY_COLUMNS]);
  expect(rows.slice(1).map((row) => row[0]).sort()).toEqual(JOBS.map(([title]) => title).sort());
  await page.close();
});

test('an edited export is previewed, then applied', async () => {
  const page = await openCleanTracker();
  await importJobs(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exported = fs.readFileSync(await (await download).path(), 'utf8');
  const file = path.join(OUT_DIR, 'tracker-e2e-edited.csv');
  fs.writeFileSync(file, exported.replaceAll('APPLIED', 'GHOSTED'));
  await page.getByText('Import edited CSV').locator('input[type=file]').setInputFiles(file);
  const preview = page.getByRole('region', { name: 'Preview of edited CSV' });
  await expect(preview.getByText('Applied to Ghosted: 3')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Applied 3' })).toBeVisible();
  await page.screenshot({ path: path.join(OUT_DIR, 'edited-csv-preview.png') });
  await preview.getByRole('button', { name: 'Apply 3 changes' }).click();
  await expect(page.getByText('Updated 3 jobs')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Applied 0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ghosted 3' })).toBeVisible();
  await page.close();
});

test('extracts text from an uploaded PDF', async () => {
  const page = await openCleanTracker();
  await page.getByRole('tab', { name: 'Resumes' }).click();

  const pdf = minimalPdf(['TypeScript React GraphQL']);
  const genFile = path.join(OUT_DIR, 'tracker-e2e-gen.pdf');
  fs.writeFileSync(genFile, pdf);
  await page.getByRole('button', { name: 'Add resume' }).click();
  await page.getByLabel('Resume name').fill('Gen');
  await page.getByLabel('PDF (optional)').setInputFiles(genFile);
  await page.getByRole('button', { name: 'Save resume' }).click();
  const genCard = page.locator('.card', { hasText: 'Gen' });
  await expect(genCard.getByText('3 words')).toBeVisible();

  const storedBytes = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('applykit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['resumes', 'resumePdfs'], 'readonly');
          const all = tx.objectStore('resumes').getAll();
          all.onsuccess = () => {
            const record = (all.result as { id: string; name: string }[]).find((r) => r.name === 'Gen');
            if (!record) {
              reject(new Error('No resume named Gen'));
              return;
            }
            const get = tx.objectStore('resumePdfs').get(record.id);
            get.onsuccess = () => {
              const stored = get.result as { bytes: ArrayBuffer };
              db.close();
              resolve(stored.bytes.byteLength);
            };
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  expect(storedBytes).toBe(pdf.byteLength);

  const emptyFile = path.join(OUT_DIR, 'tracker-e2e-empty.pdf');
  fs.writeFileSync(emptyFile, minimalPdf([]));
  await page.getByRole('button', { name: 'Add resume' }).click();
  await page.getByLabel('Resume name').fill('Scan');
  await page.getByLabel('PDF (optional)').setInputFiles(emptyFile);
  await page.getByRole('button', { name: 'Save resume' }).click();
  await expect(
    page.locator('.card', { hasText: 'Scan' }).getByText('No text found in this PDF. Scoring needs a text PDF or the .tex.'),
  ).toBeVisible();
  await page.close();
});

test('table bulk move', async () => {
  const page = await openCleanTracker();
  await importJobs(page);
  await page.getByRole('button', { name: 'Table' }).click();
  const applied = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Applied', exact: true }) });
  await expect(applied).toHaveCount(3);
  await applied.nth(0).getByRole('checkbox').check();
  await applied.nth(1).getByRole('checkbox').check();
  await expect(page.getByText('2 selected')).toBeVisible();
  await page.getByLabel('Move to').selectOption('Ghosted');
  await page.getByRole('button', { name: 'Board' }).click();
  await expect(page.getByRole('button', { name: 'Ghosted 2' })).toBeVisible();
  await page.close();
});
