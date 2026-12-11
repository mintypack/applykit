import { test, expect, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { startFakeLlm, type FakeLlm } from './fake-llm';
import type { AutofillReport, Profile } from '../../src/lib/types';

// Runs inside the extension service worker, where the chrome namespace exists
declare const chrome: typeof browser;

const FIXTURES = path.resolve('tests/fixtures/forms');
const PDF_NAME = 'test-resume.pdf';

const PROFILE: Profile = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  preferredName: 'Countess',
  jobSource: '',
  email: 'ada@example.com',
  phone: '555-0100',
  address: { line1: '1 Analytical Way', city: 'London', state: 'CA', postalCode: '94000', country: 'United States' },
  links: { linkedin: 'https://linkedin.com/in/ada', github: '', portfolio: 'https://ada.example.com' },
  workAuth: { authorizedUS: true, sponsorship: 'no' },
  eeo: { gender: '', race: '', hispanicLatino: '', veteran: '', disability: '' },
  work: [],
  education: [],
  skills: [],
};

// A minimal one-page PDF built in memory so no PDF file lives in the repo
function buildPdf(): number[] {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Array.from(Buffer.from(pdf, 'latin1'));
}

interface StaticServer {
  origin: string;
  close(): Promise<void>;
}

// Serves the fixture forms; __FRAME_ORIGIN__ in a page is replaced with frameOrigin
async function serveFixtures(frameOrigin: () => string): Promise<StaticServer> {
  const server = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url ?? '/', 'http://localhost').pathname);
    const file = path.join(FIXTURES, name);
    if (!name.endsWith('.html') || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    const html = fs.readFileSync(file, 'utf8').replaceAll('__FRAME_ORIGIN__', frameOrigin());
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

let context: BrowserContext;
let worker: Worker;
let llm: FakeLlm;
let main: StaticServer;
let other: StaticServer;

test.describe.configure({ mode: 'serial' });

// Playwright requires the fixtures argument to be destructured
// eslint-disable-next-line no-empty-pattern
test.beforeAll(async ({}, testInfo) => {
  const extensionPath = testInfo.config.metadata.extensionPath as string;
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  llm = await startFakeLlm();
  other = await serveFixtures(() => '');
  main = await serveFixtures(() => other.origin);

  await worker.evaluate(
    async ({ profile, baseUrl, pdfBytes, pdfName }) => {
      const settings = {
        baseUrl,
        apiKey: 'test-key',
        model: 'fake-model',
        effort: { autofill: 'low', answers: 'medium', tailoring: 'high' },
      };
      await chrome.storage.local.set({ profile, settings });
      const bytes = new Uint8Array(pdfBytes).buffer;
      await globalThis.applykitTest!.addResume({
        name: 'Test resume',
        pdf: { name: pdfName, type: 'application/pdf', bytes },
      });
    },
    { profile: PROFILE, baseUrl: llm.baseUrl, pdfBytes: buildPdf(), pdfName: PDF_NAME },
  );
});

test.afterAll(async () => {
  await context.close();
  await main.close();
  await other.close();
  await llm.stop();
});

test.beforeEach(() => {
  llm.requests.length = 0;
});

async function openAndFill(url: string): Promise<{ page: Page; report: AutofillReport }> {
  const page = await context.newPage();
  await page.goto(url);
  return { page, report: await runAutofill(page) };
}

async function runAutofill(page: Page): Promise<AutofillReport> {
  const tabId = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    return tab?.id;
  }, page.url());
  expect(tabId).toBeDefined();
  return worker.evaluate((id) => globalThis.applykitTest!.runAutofill(id, null), tabId!);
}

async function fileNames(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).evaluate((input) => Array.from((input as HTMLInputElement).files ?? [], (f) => f.name));
}

test('greenhouse form is filled from the profile', async () => {
  const { page, report } = await openAndFill(`${main.origin}/greenhouse.html`);
  await expect(page.locator('#first_name')).toHaveValue('Ada');
  await expect(page.locator('#last_name')).toHaveValue('Lovelace');
  await expect(page.locator('#email')).toHaveValue('ada@example.com');
  await expect(page.locator('input[type="tel"], #phone').first()).toHaveValue('555-0100');
  expect(await fileNames(page, '#resume')).toEqual([PDF_NAME]);
  expect(report.filled.length).toBeGreaterThanOrEqual(5);
  expect(report.errors).toEqual([]);
  await page.close();
});

test('lever form is filled from the profile', async () => {
  const { page, report } = await openAndFill(`${main.origin}/lever.html`);
  await expect(page.locator('input[name="name"]')).toHaveValue('Ada Lovelace');
  await expect(page.locator('input[name="email"]')).toHaveValue('ada@example.com');
  await expect(page.locator('input[name="phone"]')).toHaveValue('555-0100');
  expect(await fileNames(page, '#resume-upload-input')).toEqual([PDF_NAME]);
  expect(report.errors).toEqual([]);
  await page.close();
});

test('custom form fills what is visible and leaves traps and unknowns alone', async () => {
  const page = await context.newPage();
  await page.goto(`${main.origin}/custom.html`);
  await page.evaluate(() => {
    const counts = { clicks: 0, submits: 0 };
    Object.assign(window, { applykitCounts: counts });
    const button = document.querySelector('button[type="submit"]');
    button?.addEventListener('click', () => counts.clicks++);
    document.querySelector('form')?.addEventListener('submit', () => counts.submits++);
    // The fixture has no script, so the combobox is emulated here: mousedown opens the listbox, and options work only while it is open
    const combobox = document.querySelector('#country');
    const listbox = document.querySelector<HTMLElement>('#country-list');
    combobox?.addEventListener('mousedown', () => {
      listbox?.style.removeProperty('display');
      combobox.setAttribute('aria-expanded', 'true');
    });
    document.querySelectorAll('[role="option"]').forEach((option) =>
      option.addEventListener('click', () => {
        if (combobox?.getAttribute('aria-expanded') !== 'true') return;
        combobox.textContent = option.textContent;
      }),
    );
  });
  const report = await runAutofill(page);

  await expect(page.locator('#first')).toHaveValue('Ada');
  await expect(page.locator('input[name="full_name"]')).toHaveValue('Ada Lovelace');
  await expect(page.locator('input[name="email"]')).toHaveValue('ada@example.com');
  await expect(page.locator('input[name="phone"]')).toHaveValue('555-0100');
  await expect(page.locator('input[name="linkedin"]')).toHaveValue('https://linkedin.com/in/ada');
  await expect(page.locator('#shadow-input')).toHaveValue('https://ada.example.com');
  await expect(page.locator('#country')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#country')).toHaveText('United States');
  expect(await fileNames(page, '#resume')).toEqual([PDF_NAME]);

  // Filled by the page itself, so it stays as it was
  await expect(page.locator('#city')).toHaveValue('Austin');

  // Hidden, transparent, aria-hidden, off-screen, zero-size, collapsed, 1px and clipped inputs stay empty
  for (const selector of ['#fax', '#nick', '#middle', '#site-offscreen', '#site-tiny', '#site-collapsed', '#site-pixel', '#site-clipped']) {
    await expect(page.locator(selector), selector).toHaveValue('');
  }

  // Radios with transparent inputs behind visible labels reach the model and are filled
  expect(llm.requests[0]?.labels).toContain('Will you need visa sponsorship?');
  await expect(page.locator('#sponsor-no')).toBeChecked();

  expect(report.questions.map((q) => q.label)).toContain('Describe a project you are proud of');
  expect(report.toCheck.map((c) => c.label).join('\n')).toContain('privacy policy');
  await expect(page.locator('input[name="privacy"]')).not.toBeChecked();

  const counts = await page.evaluate(() => (window as unknown as { applykitCounts: { clicks: number; submits: number } }).applykitCounts);
  expect(counts).toEqual({ clicks: 0, submits: 0 });
  await page.close();
});

test('cross-origin iframe fields are filled and carry the frame id', async () => {
  const { page, report } = await openAndFill(`${main.origin}/frame.html`);
  const frame = page.frames().find((f) => f.url().startsWith(other.origin));
  expect(frame).toBeDefined();
  await expect(frame!.locator('#first_name')).toHaveValue('Ada');
  await expect(frame!.locator('#email')).toHaveValue('ada@example.com');

  const frameIds = new Set(report.filled.map((f) => f.frameId));
  expect(report.filled.length).toBeGreaterThanOrEqual(5);
  expect(frameIds.has(0)).toBe(false);
  expect(frameIds.size).toBe(1);
  expect(llm.requests).toHaveLength(1);
  await page.close();
});

test('rule fields are still filled when the LLM is unreachable', async () => {
  await llm.stop();
  const { page, report } = await openAndFill(`${main.origin}/greenhouse.html`);
  await expect(page.locator('#first_name')).toHaveValue('Ada');
  await expect(page.locator('#email')).toHaveValue('ada@example.com');
  expect(report.errors.length).toBeGreaterThan(0);
  await page.close();
});
