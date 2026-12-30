import { test, expect, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DRAFT_ANSWER, startFakeLlm, type FakeLlm } from './fake-llm';
import { emulationScript } from '../helpers/workday-emulation';
import { minimalPdf } from '../helpers/minimalPdf';
import { DRAFT_HOST_ATTR } from '../../src/lib/autofill/draftHost';
import type { AutofillReport, Memory, Profile } from '../../src/lib/types';

// Runs inside the extension service worker, where the chrome namespace exists
declare const chrome: typeof browser;

const FIXTURES = path.resolve('tests/fixtures/forms');
const PDF_NAME = 'test-resume.pdf';
// Buttons on the My Experience page that Applykit never clicks
const NEVER_IDS = ['delete-file', 'select-files', 'dateIcon', 'pageFooterBackButton', 'pageFooterNextButton', 'backToJobPosting'];

// The 14 Workday fixtures, swapped in by the emulation when a captured state is reached
const CAPTURES: Record<string, string> = Object.fromEntries(
  fs
    .readdirSync(FIXTURES)
    .filter((name) => name.startsWith('workday-') && name.endsWith('.html'))
    .map((name) => [name, fs.readFileSync(path.join(FIXTURES, name), 'utf8')]),
);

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

// One job and one degree that the Workday captures can take: Sanford Medical Center is the only exact school result,
// and the Field of Study search picks Computer and Information Science by itself
const WORKDAY_PROFILE: Profile = {
  ...PROFILE,
  address: { ...PROFILE.address, state: 'MI' },
  eeo: { ...PROFILE.eeo, gender: 'Female' },
  work: [{ company: 'Initech', title: 'Software Engineer', location: 'Remote', start: '2021-03', end: '2023-06', description: 'Built tools' }],
  education: [{ school: 'Sanford Medical Center', degree: 'Bachelor of Science', field: 'Computer Science', start: '2016-09', end: '2020-05', gpa: '' }],
};

// Every click on the page and every form submit, as installCounters records them
interface PageClick {
  automationId: string | null;
  // The formField-<name> the click landed in, or null outside a form field
  field: string | null;
  // The section heading id of a My Experience section the click landed in
  section: string | null;
  trigger: boolean;
  option: boolean;
  text: string;
}

interface PageEvents {
  clicks: PageClick[];
  submits: number;
}

// Records every click and submit on the page; runs in the page, so it uses nothing from module scope
function installCounters(): void {
  const events: PageEvents = { clicks: [], submits: 0 };
  Object.assign(window, { pageEvents: events });
  document.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const target = event.target;
      const hit = target.closest('button, [role="option"], input, a, label') ?? target;
      events.clicks.push({
        automationId: hit.getAttribute('data-automation-id'),
        field: target.closest('[data-automation-id^="formField-"]')?.getAttribute('data-automation-id') ?? null,
        section: target.closest('[aria-labelledby$="-section"]')?.getAttribute('aria-labelledby') ?? null,
        trigger: target.closest('button[aria-haspopup="listbox"]') !== null,
        option: target.closest('[role="option"]') !== null,
        text: (hit.textContent ?? '').replace(/\s+/g, ' ').trim(),
      });
    },
    true,
  );
  document.addEventListener('submit', () => events.submits++, true);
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
  await context.addInitScript(installCounters);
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
    { profile: PROFILE, baseUrl: llm.baseUrl, pdfBytes: Array.from(minimalPdf([])), pdfName: PDF_NAME },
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
  llm.drafts.length = 0;
  llm.styleNotes.length = 0;
});

async function openAndFill(url: string): Promise<{ page: Page; report: AutofillReport }> {
  const page = await context.newPage();
  await page.goto(url);
  return { page, report: await runAutofill(page) };
}

async function tabIdOf(page: Page): Promise<number> {
  const tabId = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    return tab?.id;
  }, page.url());
  expect(tabId).toBeDefined();
  return tabId!;
}

async function runAutofill(page: Page): Promise<AutofillReport> {
  const tabId = await tabIdOf(page);
  return worker.evaluate((id) => globalThis.applykitTest!.runAutofill(id, null), tabId);
}

async function setProfile(profile: Profile): Promise<void> {
  await worker.evaluate((p) => chrome.storage.local.set({ profile: p }), profile);
}

async function memory(): Promise<Memory> {
  return worker.evaluate(async () => (await chrome.storage.local.get('memory')).memory as Memory);
}

// The draft the side panel stored for a question card, if any
async function storedDraft(tabId: number, id: string): Promise<string | undefined> {
  return worker.evaluate(
    async ({ key, entry }) => ((await chrome.storage.session.get(key))[key] as Record<string, { draft: string }> | undefined)?.[entry]?.draft,
    { key: `drafts:${tabId}`, entry: `0:${id}` },
  );
}

// Opens a Workday fixture with the emulation installed, without running autofill
async function openWorkdayPage(name: string): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript({ content: emulationScript(CAPTURES) });
  await page.goto(`${main.origin}/${name}`);
  return page;
}

async function openWorkday(name: string): Promise<{ page: Page; report: AutofillReport }> {
  const page = await openWorkdayPage(name);
  return { page, report: await runAutofill(page) };
}

async function pageEvents(page: Page): Promise<PageEvents> {
  return page.evaluate(() => (window as unknown as { pageEvents: PageEvents }).pageEvents);
}

// The text input of a Workday form field
function field(page: Page, name: string) {
  return page.locator(`[data-automation-id="formField-${name}"] input`);
}

// Each option click with the form field of the dropdown opened just before it
function picks(clicks: PageClick[]): { field: string | null; option: string }[] {
  return clicks.flatMap((click, i) => (click.option ? [{ field: clicks.slice(0, i).findLast((c) => c.trigger)?.field ?? null, option: click.text }] : []));
}

// Form fields whose dropdown was opened and closed again with no option clicked, in order
function probes(clicks: PageClick[]): (string | null)[] {
  const fields = clicks.filter((click, i) => click.trigger && !clicks[i + 1]?.option).map((click) => click.field);
  return [...new Set(fields)];
}

function filledLabels(report: AutofillReport): string[] {
  return report.filled.map((item) => item.label);
}

function checkLabels(report: AutofillReport): string[] {
  return report.toCheck.map((item) => item.label);
}

function allLabels(report: AutofillReport): string[] {
  return [...filledLabels(report), ...checkLabels(report), ...report.questions.map((item) => item.label)];
}

// The question dropdowns on a page: their form field and their legend as the browser renders it, without the required marker
async function questionFields(page: Page): Promise<{ field: string; label: string }[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-automation-id^="formField-"]'))
      .filter((container) => container.querySelector('button[aria-haspopup="listbox"]') && container.querySelector('legend'))
      .map((container) => {
        const legend = container.querySelector('legend') as HTMLElement;
        const label = legend.innerText.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
        return { field: container.getAttribute('data-automation-id')!, label };
      }),
  );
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

test('ashby form keeps each question under its title and leaves the resume parser upload alone', async () => {
  const { page, report } = await openAndFill(`${main.origin}/ashby.html`);
  await expect(page.locator('#_systemfield_name')).toHaveValue('Ada Lovelace');
  expect(await fileNames(page, '#_systemfield_resume')).toEqual([PDF_NAME]);
  expect(await fileNames(page, '.ashby-application-form-autofill-input-root input')).toEqual([]);
  const labels = allLabels(report);
  expect(labels).toEqual(
    expect.arrayContaining([
      'Location',
      'Are you legally authorized to work in the country this role is located?',
      'Race',
      'Are you fluent in any of these languages?',
    ]),
  );
  // Options are not questions, and an answered Yes or No is left as it is
  expect(labels).not.toContain('Arabic');
  expect(labels).not.toContain('Are you excited to work in-office five days a week?');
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

test.describe('Workday', () => {
  test.beforeAll(async () => {
    await setProfile(WORKDAY_PROFILE);
  });

  test.afterAll(async () => {
    await setProfile(PROFILE);
  });

  test.beforeEach(async () => {
    await worker.evaluate(() => globalThis.applykitTest!.setMemory({ notes: [], answers: [] }));
  });

  test('workday-info fills the profile and picks only from captured lists', async () => {
    const { page, report } = await openWorkday('workday-info.html?source=LinkedIn');
    expect(new URL(page.url()).searchParams.get('source')).toBe('LinkedIn');

    await expect(field(page, 'legalName--firstName')).toHaveValue('Ada');
    await expect(field(page, 'legalName--lastName')).toHaveValue('Lovelace');
    await expect(field(page, 'addressLine1')).toHaveValue('1 Analytical Way');
    await expect(field(page, 'city')).toHaveValue('London');
    await expect(field(page, 'postalCode')).toHaveValue('94000');
    await expect(field(page, 'phoneNumber')).toHaveValue('555-0100');

    const clicks = (await pageEvents(page)).clicks;
    expect(picks(clicks)).toEqual([
      { field: 'formField-source', option: 'Linkedin' },
      { field: 'formField-countryRegion', option: 'Michigan' },
    ]);
    expect(filledLabels(report)).toEqual(expect.arrayContaining(['How Did You Hear About Us?', 'State']));

    // Probed, found no list, reported to check
    for (const [name, label] of [
      ['formField-country', 'Country'],
      ['formField-phoneType', 'Phone Device Type'],
    ]) {
      expect(probes(clicks), name).toContain(name);
      expect(checkLabels(report), label).toContain(label);
      expect(filledLabels(report), label).not.toContain(label);
    }

    // One report line per dropdown: no "Select One Required" label and no line for the text input beside a dropdown
    const labels = allLabels(report);
    expect(labels.filter((label) => /select one/i.test(label))).toEqual([]);
    for (const label of ['How Did You Hear About Us?', 'Country', 'State', 'Phone Device Type']) {
      expect(labels.filter((l) => l === label), label).toHaveLength(1);
    }
    expect(clicks.filter((click) => !click.trigger && !click.option)).toEqual([]);
    expect(report.errors).toEqual([]);
    await page.close();
  });

  test('workday-phonecode-pill leaves the chosen phone code alone', async () => {
    const { page, report } = await openWorkday('workday-phonecode-pill.html');
    const phoneCode = page.locator('[data-automation-id="formField-countryPhoneCode"]');
    await expect(phoneCode.locator('[id^="pill-"]')).toHaveAttribute('aria-label', 'United States of America (+1), press delete to clear value.');
    await expect(phoneCode.locator('input')).toHaveValue('');
    expect(filledLabels(report)).not.toContain('Country Phone Code');
    expect((await pageEvents(page)).clicks.filter((click) => click.field === 'formField-countryPhoneCode')).toEqual([]);
    await page.close();
  });

  test('workday-experience adds one row per entry and fills it', async () => {
    const { page, report } = await openWorkday('workday-experience.html');
    const events = await pageEvents(page);
    const adds = events.clicks.filter((click) => click.automationId === 'add-button');
    expect(adds.map((click) => click.section)).toEqual(['Work-Experience-section', 'Education-section']);

    const work = page.locator('[aria-labelledby="Work-Experience-section"]');
    await expect(work.locator('[name="jobTitle"]')).toHaveValue('Software Engineer');
    await expect(work.locator('[name="companyName"]')).toHaveValue('Initech');
    await expect(work.locator('[name="location"]')).toHaveValue('Remote');
    await expect(work.locator('[data-automation-id="formField-roleDescription"] textarea')).toHaveValue('Built tools');
    await expect(work.locator('[id$="--startDate-dateSectionMonth-input"]')).toHaveValue('03');
    await expect(work.locator('[id$="--startDate-dateSectionMonth-input"]')).toHaveAttribute('data-saved', '03');
    await expect(work.locator('[id$="--startDate-dateSectionYear-input"]')).toHaveValue('2021');
    await expect(work.locator('[id$="--startDate-dateSectionYear-input"]')).toHaveAttribute('data-saved', '2021');
    await expect(work.locator('[id$="--endDate-dateSectionMonth-input"]')).toHaveValue('06');
    await expect(work.locator('[id$="--endDate-dateSectionMonth-input"]')).toHaveAttribute('data-saved', '06');
    await expect(work.locator('[id$="--endDate-dateSectionYear-input"]')).toHaveValue('2023');
    await expect(work.locator('[id$="--endDate-dateSectionYear-input"]')).toHaveAttribute('data-saved', '2023');
    const education = page.locator('[aria-labelledby="Education-section"]');
    await expect(education.locator('[id$="--firstYearAttended-dateSectionYear-input"]')).toHaveValue('2016');
    await expect(education.locator('[id$="--firstYearAttended-dateSectionYear-input"]')).toHaveAttribute('data-saved', '2016');
    await expect(education.locator('[id$="--lastYearAttended-dateSectionYear-input"]')).toHaveValue('2020');
    await expect(education.locator('[id$="--lastYearAttended-dateSectionYear-input"]')).toHaveAttribute('data-saved', '2020');

    // The school leaf from workday-school-search.html, then the degree from workday-degree-open.html
    expect(events.clicks.filter((click) => click.option).map((click) => [click.automationId, click.text])).toEqual([
      ['menuItem', 'Sanford Medical Center'],
      [null, 'Bachelor of Science'],
    ]);
    expect(picks(events.clicks)).toContainEqual({ field: 'formField-degree', option: 'Bachelor of Science' });

    // The resume already uploaded is not set again
    expect(await fileNames(page, 'input[type="file"]')).toEqual([]);
    expect(allLabels(report).filter((label) => /resume/i.test(label))).toEqual([]);

    expect(events.clicks.filter((click) => click.automationId !== null && NEVER_IDS.includes(click.automationId))).toEqual([]);
    expect(events.submits).toBe(0);
    // The leaf click commits the school, so its pill shows and its results close
    await expect(education.locator('[data-automation-id="formField-school"] [id^="pill-"]')).toHaveText('Sanford Medical Center');
    expect(filledLabels(report)).toContain('Education 1: School or University');
    // Enter picked another field of study by itself; the pick stays and is left to check
    await expect(education.locator('[data-automation-id="formField-fieldOfStudy"] [id^="pill-"]')).toHaveText('Computer and Information Science');
    expect(report.toCheck).toContainEqual(expect.objectContaining({ label: 'Education 1: Field of Study', reason: 'Check the selection' }));
    expect(checkLabels(report).filter((label) => label === '')).toEqual([]);
    await page.close();
  });

  test('workday-questions-1 leaves every uncaptured question to the owner', async () => {
    const { page, report } = await openWorkday('workday-questions-1.html');
    const clicks = (await pageEvents(page)).clicks;
    const questions = await questionFields(page);
    expect(questions).toHaveLength(5);

    // The question captured open in workday-yesno-open.html is on workday-questions-2.html, so no list opens here
    expect(clicks.filter((click) => click.option)).toEqual([]);
    expect(report.filled).toEqual([]);
    for (const { label } of questions) expect(checkLabels(report), label).toContain(label);
    // Each probe waits out its time for a list, so the frame's 6 second budget reaches the first four
    expect(probes(clicks)).toEqual(questions.slice(0, 4).map((q) => q.field));
    expect(clicks.filter((click) => !click.trigger)).toEqual([]);

    const employers = checkLabels(report).filter((label) => label.includes('Acme companies?'));
    expect(employers).toEqual([
      'Are you currently employed at any of the following Acme companies? Long text removed.',
      'Have you been previously employed at any of the following Acme companies? Long text removed.',
    ]);

    const accommodation = page.locator('textarea');
    await expect(accommodation).toHaveValue('');
    expect(report.questions.map((q) => q.label)).toEqual([
      'If there is an essential job function for which you would require accommodation, please identify each such specific job function.',
    ]);
    await page.close();
  });

  test('workday-questions-2 picks the captured question and leaves the rest', async () => {
    const { page, report } = await openWorkday('workday-questions-2.html');
    const clicks = (await pageEvents(page)).clicks;
    const questions = await questionFields(page);
    const [overtime, ...others] = questions;

    // The fake model answers the overtime question from workAuth.authorizedUS, so Yes from workday-yesno-open.html is clicked
    expect(overtime?.label).toBe('Will you work overtime or extra days, if necessary?');
    expect(picks(clicks)).toEqual([{ field: overtime?.field, option: 'Yes' }]);
    expect(report.filled).toEqual([expect.objectContaining({ label: overtime?.label, source: 'llm' })]);
    expect(others).toHaveLength(3);
    for (const { label } of others) expect(checkLabels(report), label).toContain(label);
    expect(probes(clicks)).toEqual(questions.map((q) => q.field));

    for (const label of ['How soon after accepting an offer would you be able to start working?', 'What is your desired rate of pay?']) {
      await expect(page.locator('[data-automation-id^="formField-"]', { hasText: label }).locator('textarea'), label).toHaveValue('');
    }
    await page.close();
  });

  test('workday-websites adds only the link the page lacks and leaves the rest', async () => {
    await setProfile({ ...WORKDAY_PROFILE, links: { linkedin: 'https://linkedin.com/in/ada', github: 'https://github.com/ada', portfolio: '' } });
    try {
      const page = await openWorkdayPage('workday-websites.html');
      // The page already holds the GitHub link, with a trailing slash
      const urls = page.locator('[aria-labelledby="Websites-section"] [name="url"]');
      await urls.first().evaluate((input) => ((input as HTMLInputElement).value = 'https://github.com/ada/'));
      const report = await runAutofill(page);
      const events = await pageEvents(page);

      expect(events.clicks.map((click) => [click.automationId, click.section])).toEqual([['add-button', 'Websites-section']]);
      await expect(urls).toHaveCount(2);
      await expect(urls.nth(0)).toHaveValue('https://github.com/ada/');
      await expect(urls.nth(1)).toHaveValue('https://linkedin.com/in/ada');
      expect(filledLabels(report)).toEqual(['Website 2: URL']);
      expect(report.toCheck).toEqual([]);
      expect(events.submits).toBe(0);
      await page.close();
    } finally {
      await setProfile(WORKDAY_PROFILE);
    }
  });

  test('workday-disclosures picks gender, ticks the terms and never moves on', async () => {
    const { page, report } = await openWorkday('workday-disclosures.html');
    const events = await pageEvents(page);

    expect(picks(events.clicks)).toEqual([{ field: 'formField-gender', option: 'Female' }]);
    for (const [name, label] of [
      ['formField-ethnicity', 'Please select your race/ethnicity that most accurately describes how you identify yourself.'],
      ['formField-hispanicOrLatino', 'Hispanic or Latino? Please select the identification that most accurately describes how you identify yourself.'],
      ['formField-veteranStatus', 'Please select the veteran status which most accurately describes how you identify yourself.'],
    ]) {
      expect(probes(events.clicks), name).toContain(name);
      expect(checkLabels(report), name).toContain(label);
    }

    await expect(page.locator('[data-automation-id="formField-acceptTermsAndAgreements"] input[type="checkbox"]')).toBeChecked();
    expect(filledLabels(report)).toContain('Ticked: I agree to the Terms & Conditions and Privacy Policy');
    expect(events.clicks.filter((click) => click.automationId === 'pageFooterNextButton')).toEqual([]);
    expect(events.submits).toBe(0);
    await page.close();
  });

  test('learning saves a typed answer, refills it, and never saves a date of birth', async () => {
    const page = await openWorkdayPage('workday-info.html');
    await page.locator('[data-automation-id="applyFlowPage"]').evaluate((flow) => {
      const holder = document.createElement('div');
      holder.innerHTML = '<label for="dob">Date of birth</label><input id="dob" type="text">';
      flow.append(holder);
    });
    const report = await runAutofill(page);
    expect(checkLabels(report)).toEqual(expect.arrayContaining(['Address Line 2', 'Date of birth']));

    // The date of birth is typed first, so the address line's save shows its message was handled too
    await page.locator('#dob').pressSequentially('01/02/1990');
    await page.keyboard.press('Tab');
    await field(page, 'addressLine2').pressSequentially('Apartment 4');
    await page.keyboard.press('Tab');
    await expect.poll(async () => (await memory()).answers.map((a) => [a.question, a.answer])).toEqual([['Address Line 2', 'Apartment 4']]);
    await page.close();

    const again = await openWorkdayPage('workday-info.html');
    const second = await runAutofill(again);
    await expect(field(again, 'addressLine2')).toHaveValue('Apartment 4');
    expect(second.filled).toContainEqual(expect.objectContaining({ label: 'Address Line 2', source: 'saved' }));
    await again.close();
  });
});

test('answers: a page Draft button drafts in the panel and Insert fills within the limit', async () => {
  await worker.evaluate(async () => {
    await chrome.storage.local.remove('answerLog');
    await globalThis.applykitTest!.setMaster('Ada Lovelace wrote the first published program for the Analytical Engine.');
  });
  const page = await openWorkdayPage('workday-questions-1.html');
  await page.locator('textarea').evaluate((textarea) => textarea.setAttribute('maxlength', '200'));
  const report = await runAutofill(page);
  const question = report.questions[0];
  expect(question?.maxLength).toBe(200);

  // A trusted click on Draft opens the side panel, which drafts the question and stores the draft for its card
  await page.bringToFront();
  await page.locator(`[${DRAFT_HOST_ATTR}]`).click();
  const tabId = await tabIdOf(page);
  await expect.poll(() => storedDraft(tabId, question!.id), { timeout: 15_000 }).toBeDefined();
  const draft = (await storedDraft(tabId, question!.id))!;
  expect(llm.drafts).toHaveLength(1);
  expect(llm.drafts[0]).toContain('Keep the answer within 200 characters.');
  expect(llm.drafts[0]).toContain('Ada Lovelace wrote the first published program');
  expect(draft.length).toBeLessThanOrEqual(200);
  expect(DRAFT_ANSWER.startsWith(draft)).toBe(true);

  // The owner edits the draft before inserting, so the model is asked for a style note and answers NONE
  const edited = draft.replace('time, and', 'time and');
  expect(edited).not.toBe(draft);
  const reply = await worker.evaluate(({ tabId, id, text }) => globalThis.applykitTest!.insert(tabId, 0, id, text), { tabId, id: question!.id, text: edited });
  expect(reply).toEqual({ ok: true });
  await expect(page.locator('textarea')).toHaveValue(edited);
  expect((await page.locator('textarea').inputValue()).length).toBeLessThanOrEqual(200);

  const log = await worker.evaluate(async () => (await chrome.storage.local.get('answerLog')).answerLog as { question: string; answer: string }[]);
  expect(log).toEqual([expect.objectContaining({ question: question!.label, answer: edited })]);
  await expect.poll(() => llm.styleNotes.length).toBe(1);
  expect((await memory()).notes).toEqual([]);
  await page.close();
});

test('page CSS that hides buttons does not hide Draft', async () => {
  const page = await openWorkdayPage('workday-questions-1.html');
  await page.addStyleTag({ content: 'button { display: none !important; }' });
  await expect(page.locator('[data-automation-id="pageFooterNextButton"]')).toBeHidden();
  const report = await runAutofill(page);
  expect(report.questions).toHaveLength(1);
  await expect(page.locator(`[${DRAFT_HOST_ATTR}]`)).toBeVisible();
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
