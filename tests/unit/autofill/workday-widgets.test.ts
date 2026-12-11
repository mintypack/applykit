import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareFrame } from '../../../src/lib/autofill/frame';
import { resolveOptionLabel } from '../../../src/lib/autofill/labels';
import { mergeScan, scanFields, type ScanResult } from '../../../src/lib/autofill/scan';
import { isWorkday } from '../../../src/lib/autofill/workday/detect';
import { fillWidget, scanExtra, workdayLabel } from '../../../src/lib/autofill/workday/widgets';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';
import type { FrameReport, ResumePdfWire, ScannedField } from '../../../src/lib/types';
import { emulateWorkday } from '../../helpers/workday-emulation';

const FIXTURES = resolve(__dirname, '../../fixtures/forms');
const captures: Record<string, string> = Object.fromEntries(
  readdirSync(FIXTURES)
    .filter((name) => name.startsWith('workday-') && name.endsWith('.html'))
    .map((name) => [name, readFileSync(resolve(FIXTURES, name), 'utf8')]),
);
const scanOptions = { checkGeometry: false };
const pdf: ResumePdfWire = { name: 'cv.pdf', type: 'application/pdf', base64: btoa('%PDF') };

let clicks: Element[] = [];
function recordClick(event: Event): void {
  if (event.target instanceof Element) clicks.push(event.target);
}

function load(name: string): void {
  const html = captures[name];
  if (html === undefined) throw new Error(`missing fixture ${name}`);
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  emulateWorkday(document, captures);
}

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

// The Workday scan as the frame pipeline builds it
function scanWorkday(): ScanResult {
  return mergeScan(scanFields(document, scanOptions), scanExtra(document), workdayLabel);
}

function fieldOf(scan: ScanResult, label: string, nth = 0): { field: ScannedField; els: Element[] } {
  const field = scan.fields.filter((f) => f.label === label)[nth];
  if (!field) throw new Error(`no field ${label}: ${scan.fields.map((f) => f.label).join(' | ')}`);
  return { field, els: scan.elements.get(field.id) ?? [] };
}

async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

async function prepare(resumeId: string | null = null): Promise<FrameReport> {
  const result = await settle(prepareFrame({ profile: EMPTY_PROFILE, resumeId, getResume: async () => pdf, scanOptions }));
  return result.report;
}

beforeEach(() => {
  vi.useFakeTimers();
  clicks = [];
  document.addEventListener('click', recordClick, true);
});

afterEach(() => {
  document.removeEventListener('click', recordClick, true);
  vi.useRealTimers();
});

describe('Workday detection', () => {
  it('detects Workday by host and by applyFlowPage', () => {
    const tenant = new Window({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/apply' });
    const portal = new Window({ url: 'https://wd5.myworkday.com/acme/d/task.htmld' });
    const other = new Window({ url: 'https://jobs.example.com/apply' });
    expect(isWorkday(tenant.document as unknown as Document)).toBe(true);
    expect(isWorkday(portal.document as unknown as Document)).toBe(true);
    expect(isWorkday(other.document as unknown as Document)).toBe(false);
    load('workday-info.html');
    expect(isWorkday(document)).toBe(true);
    document.body.innerHTML = '<form><input name="q"></form>';
    expect(isWorkday(document)).toBe(false);
  });
});

describe('Workday labels', () => {
  it('question dropdowns are labelled by their legend', () => {
    load('workday-questions-1.html');
    const dropdowns = scanWorkday().fields.filter((f) => f.kind === 'combobox');
    expect(dropdowns).toHaveLength(5);
    expect(dropdowns.map((f) => f.label)).not.toContain('Select One Required');
    expect(dropdowns.map((f) => f.label)).toContainEqual(
      expect.stringMatching(/^Are you legally authorized to work in the country of the job you are applying for\?/),
    );
    expect(dropdowns.map((f) => f.label)).toContainEqual(expect.stringMatching(/^Are you 18 years of age, or older\?/));
    expect(dropdowns.every((f) => !f.label.includes('*'))).toBe(true);
  });

  it('a legend made of several paragraphs joins them with one space', () => {
    load('workday-questions-1.html');
    const labels = scanWorkday().fields.map((f) => f.label);
    expect(labels).toContain('Are you currently employed at any of the following Acme companies? Long text removed.');
    expect(labels).toContain('Have you been previously employed at any of the following Acme companies? Long text removed.');
  });

  it('a label split over block elements keeps its words apart', () => {
    document.body.innerHTML = `
      <div data-automation-id="formField-q1"><fieldset><legend><div><p>Notice period</p><p>in weeks</p><div>for this role</div></div></legend>
        <input type="text" id="q1" aria-label="answer"></fieldset></div>`;
    const input = document.getElementById('q1') as Element;
    expect(workdayLabel(input)).toBe('Notice period in weeks for this role');
  });

  it('the text input beside a dropdown is not a field', () => {
    load('workday-questions-1.html');
    const scan = scanWorkday();
    expect(scan.fields.map((f) => f.kind).sort()).toEqual(['combobox', 'combobox', 'combobox', 'combobox', 'combobox', 'textarea']);
    const { owned } = scanExtra(document);
    const beside = Array.from(document.querySelectorAll('button[aria-haspopup="listbox"] + input[type="text"]'));
    expect(beside).toHaveLength(5);
    expect(beside.every((input) => owned.has(input))).toBe(true);
  });

  it('My Information dropdowns are labelled by their label', () => {
    load('workday-info.html');
    const labels = scanWorkday()
      .fields.filter((f) => f.kind === 'combobox' && !f.typeable)
      .map((f) => f.label);
    expect(labels).toEqual(['How Did You Hear About Us?', 'Country', 'State', 'Phone Device Type']);
  });
});

describe('Workday widgets', () => {
  it('scan finds the pickers, dates and currently-work-here', () => {
    load('workday-info.html');
    const phoneCode = fieldOf(scanWorkday(), 'Country Phone Code').field;
    expect(phoneCode).toMatchObject({ kind: 'combobox', typeable: true, hasValue: false, required: true });

    load('workday-experience-rows.html');
    const scan = scanWorkday();
    expect(fieldOf(scan, 'School or University').field).toMatchObject({ kind: 'combobox', typeable: true, section: 'Education 1' });
    expect(fieldOf(scan, 'Field of Study').field).toMatchObject({ kind: 'combobox', typeable: true });
    expect(fieldOf(scan, 'From', 0)).toMatchObject({ field: { kind: 'monthYear', hasValue: false, section: 'Work Experience 1' } });
    expect(fieldOf(scan, 'From', 0).els).toHaveLength(2);
    expect(fieldOf(scan, 'To').field).toMatchObject({ kind: 'monthYear', section: 'Work Experience 1' });
    expect(fieldOf(scan, 'From', 1)).toMatchObject({ field: { kind: 'monthYear', section: 'Education 1' } });
    expect(fieldOf(scan, 'From', 1).els).toHaveLength(1);
    expect(fieldOf(scan, 'To (Actual or Expected)').field).toMatchObject({ kind: 'monthYear' });
    expect(fieldOf(scan, 'I currently work here').field).toMatchObject({ kind: 'checkbox', hasValue: false });
    // No date part is left as a text field of its own
    expect(scan.fields.filter((f) => f.kind === 'text').map((f) => f.label)).toEqual(['Job Title', 'Company', 'Location']);
  });

  it('a picker with a pill has a value', () => {
    load('workday-phonecode-pill.html');
    expect(fieldOf(scanWorkday(), 'Country Phone Code').field.hasValue).toBe(true);
  });

  it('a picker with no pill has no value', () => {
    load('workday-experience-rows.html');
    expect(fieldOf(scanWorkday(), 'School or University').field.hasValue).toBe(false);
  });

  it('picker clicks only the leaf with the exact text', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'School or University');
    const keys: string[] = [];
    els[0]?.addEventListener('keydown', (event) => keys.push((event as KeyboardEvent).key));
    const outcome = await settle(fillWidget(field, els, { kind: 'text', text: 'Sanford Medical Center' }) ?? Promise.reject(new Error('not owned')));
    // Enter runs the search; the pick closes the results, so no Escape follows
    expect(keys).toEqual(['Enter']);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.getAttribute('data-automation-id')).toBe('promptLeafNode');
    expect(clicks[0]?.closest('[role="option"]')?.getAttribute('data-automation-id')).toBe('menuItem');
    expect(clicks[0]?.textContent?.trim()).toBe('Sanford Medical Center');
    expect(el('[data-automation-id="formField-school"] [id^="pill-"]').textContent).toBe('Sanford Medical Center');
    expect(outcome).toEqual({ ok: true });
  });

  it('a pick Enter makes itself with the wanted text is kept', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'Field of Study');
    const keys: string[] = [];
    els[0]?.addEventListener('keydown', (event) => keys.push((event as KeyboardEvent).key));
    const outcome = await settle(fillWidget(field, els, { kind: 'text', text: 'computer and information science' }) ?? Promise.reject(new Error('not owned')));
    expect(keys).toEqual(['Enter']);
    expect(clicks).toHaveLength(0);
    expect(el('[data-automation-id="formField-fieldOfStudy"] [id^="pill-"]').textContent).toBe('Computer and Information Science');
    expect(outcome).toEqual({ ok: true });
  });

  it('a pick Enter makes itself with other text is kept and left to check', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'Field of Study');
    const keys: string[] = [];
    els[0]?.addEventListener('keydown', (event) => keys.push((event as KeyboardEvent).key));
    const outcome = await settle(fillWidget(field, els, { kind: 'text', text: 'Computer Science' }) ?? Promise.reject(new Error('not owned')));
    expect(keys).toEqual(['Enter']);
    expect(clicks).toHaveLength(0);
    expect(el('[data-automation-id="formField-fieldOfStudy"] [id^="pill-"]').textContent).toBe('Computer and Information Science');
    expect(outcome).toEqual({ ok: false, reason: 'Check the selection' });
  });

  it('picker with no match clears and reports', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'School or University');
    const outcome = await settle(fillWidget(field, els, { kind: 'text', text: 'Stanford University' }) ?? Promise.reject(new Error('not owned')));
    expect(clicks).toHaveLength(0);
    expect((els[0] as HTMLInputElement).value).toBe('');
    expect(document.querySelector('[data-automation-id="promptLeafNode"]')).toBeNull();
    expect(outcome).toEqual({ ok: false, reason: 'Option not found in list' });
  });

  it('picker never picks one of several equal rows', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'School or University');
    const outcome = await settle(fillWidget(field, els, { kind: 'text', text: 'Sanford-Brown College' }) ?? Promise.reject(new Error('not owned')));
    expect(clicks).toHaveLength(0);
    expect(outcome).toEqual({ ok: false, reason: 'Option not found in list' });
  });

  it('month year date types both parts', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'From', 0);
    const outcome = await (fillWidget(field, els, { kind: 'text', text: '2021-03' }) ?? Promise.reject(new Error('not owned')));
    expect(outcome).toEqual({ ok: true });
    expect(el<HTMLInputElement>('[id$="--startDate-dateSectionMonth-input"]').value).toBe('03');
    expect(el<HTMLInputElement>('[id$="--startDate-dateSectionMonth-input"]').getAttribute('data-saved')).toBe('03');
    expect(el<HTMLInputElement>('[id$="--startDate-dateSectionYear-input"]').value).toBe('2021');
    expect(el<HTMLInputElement>('[id$="--startDate-dateSectionYear-input"]').getAttribute('data-saved')).toBe('2021');
    expect(clicks).toHaveLength(0);
  });

  it('year only date types the year', async () => {
    load('workday-experience-rows.html');
    const { field, els } = fieldOf(scanWorkday(), 'From', 1);
    const outcome = await (fillWidget(field, els, { kind: 'text', text: '2019-09' }) ?? Promise.reject(new Error('not owned')));
    expect(outcome).toEqual({ ok: true });
    expect(el<HTMLInputElement>('[id$="--firstYearAttended-dateSectionYear-input"]').value).toBe('2019');
    expect(el<HTMLInputElement>('[id$="--firstYearAttended-dateSectionYear-input"]').getAttribute('data-saved')).toBe('2019');
  });

  it('the source dropdown stays on the generic path', async () => {
    load('workday-info.html');
    const scan = scanWorkday();
    const { field, els } = fieldOf(scan, 'How Did You Hear About Us?');
    expect(fillWidget(field, els, { kind: 'option', option: 'Agency' })).toBeNull();
    expect(scanExtra(document).fields.map((f) => f.id)).not.toContain(field.id);
    // The generic probe reads the captured list through the trigger
    const { pending } = await settle(prepareFrame({ profile: EMPTY_PROFILE, resumeId: null, getResume: async () => null, scanOptions }));
    const source = pending.find((f) => f.label === 'How Did You Hear About Us?');
    expect(source?.options).toContain('Agency');
    expect(source?.options).not.toContain('Select One');
  });

  it('an uploaded resume is not uploaded again', async () => {
    load('workday-experience.html');
    const file = scanExtra(document).fields.find((f) => f.kind === 'file');
    expect(file?.hasValue).toBe(true);
    await prepare('r1');
    expect(el<HTMLInputElement>('input[type="file"]').files?.length ?? 0).toBe(0);
    const ids = clicks.map((target) => target.getAttribute('data-automation-id'));
    expect(ids).not.toContain('delete-file');
    expect(ids).not.toContain('select-files');
  });

  it('attaches the resume when no upload is listed', async () => {
    load('workday-experience.html');
    // The fixture stays as captured; the listed upload is removed at runtime
    el('[data-automation-id="file-upload-item"]').remove();
    const file = scanExtra(document).fields.find((f) => f.kind === 'file');
    expect(file).toMatchObject({ label: 'Resume/CV', hasValue: false });
    const report = await prepare('r1');
    expect(el<HTMLInputElement>('input[type="file"]').files?.[0]?.name).toBe('cv.pdf');
    expect(report.filled.map((f) => f.label)).toContain('Resume/CV');
    const ids = clicks.map((target) => target.getAttribute('data-automation-id'));
    expect(ids).not.toContain('delete-file');
    expect(ids).not.toContain('select-files');
  });
});

describe('Terms checkbox', () => {
  it('ticks the terms checkbox on the disclosures page', async () => {
    load('workday-disclosures.html');
    const box = el<HTMLInputElement>('input[type="checkbox"]');
    expect(resolveOptionLabel(box)).toBe('I agree to the Terms & Conditions and Privacy Policy');
    const report = await prepare();
    expect(box.checked).toBe(true);
    expect(report.filled.map((f) => f.label)).toContain('Ticked: I agree to the Terms & Conditions and Privacy Policy');
  });

  it('synthetic, not Workday markup: the terms rule reads the checkbox\'s own label', async () => {
    document.body.innerHTML = `
      <form>
        <fieldset><legend>Consent</legend><input type="checkbox" id="agree"><label for="agree">I agree to the terms</label></fieldset>
        <fieldset><legend>I agree to the terms</legend><input type="checkbox" id="texts"><label for="texts">Send me texts</label></fieldset>
      </form>`;
    const report = await prepare();
    expect(el<HTMLInputElement>('#agree').checked).toBe(true);
    expect(el<HTMLInputElement>('#texts').checked).toBe(false);
    expect(report.filled.map((f) => f.label)).toEqual(['Ticked: I agree to the terms']);
  });

  it('ticks a terms box worded "I have read and agree"', async () => {
    const label = 'I have read and agree to the Terms and Conditions and the arbitration agreement';
    document.body.innerHTML = `<form><input type="checkbox" id="agree"><label for="agree">${label}</label></form>`;
    const report = await prepare();
    expect(el<HTMLInputElement>('#agree').checked).toBe(true);
    expect(report.filled.map((f) => f.label)).toEqual([`Ticked: ${label}`]);
  });

  it('ticks a terms box worded "I have read, understand and accept"', async () => {
    document.body.innerHTML = `<form><input type="checkbox" id="agree"><label for="agree">I have read, understand and accept the Terms of Service</label></form>`;
    await prepare();
    expect(el<HTMLInputElement>('#agree').checked).toBe(true);
  });

  it('leaves a newsletter box that mentions accepting terms without an I lead-in', async () => {
    document.body.innerHTML = `<form><input type="checkbox" id="news"><label for="news">Subscribe to our newsletter and accept terms</label></form>`;
    const report = await prepare();
    expect(el<HTMLInputElement>('#news').checked).toBe(false);
    expect(report.filled).toEqual([]);
  });

  it.each(['I agree to receive texts, see Privacy Policy', 'I agree to receive marketing emails and accept the Terms'])(
    'does not tick the marketing consent "%s"',
    async (label) => {
      document.body.innerHTML = `<form><input type="checkbox" id="mk"><label for="mk">${label}</label></form>`;
      const report = await prepare();
      expect(el<HTMLInputElement>('#mk').checked).toBe(false);
      expect(report.filled).toEqual([]);
    },
  );

  it('synthetic, not Workday markup: a box whose label wraps it is left for the owner', async () => {
    document.body.innerHTML = `<form><label><input type="checkbox" name="privacy" value="yes" /> I agree to the privacy policy</label></form>`;
    const report = await prepare();
    expect(el<HTMLInputElement>('input[name="privacy"]').checked).toBe(false);
    expect(report.filled).toEqual([]);
  });

  it('synthetic, not Workday markup: leaves a ticked terms box ticked', async () => {
    document.body.innerHTML = `<form><input type="checkbox" id="agree" checked><label for="agree">I accept the privacy policy</label></form>`;
    await prepare();
    expect(el<HTMLInputElement>('#agree').checked).toBe(true);
    expect(clicks).toHaveLength(0);
  });

  it('SMS Opt-in and WhatsApp Opt-in are not ticked', async () => {
    load('workday-info.html');
    await prepare();
    expect(el<HTMLInputElement>('[data-automation-id="phone-sms-opt-in"]').checked).toBe(false);
    expect(el<HTMLInputElement>('[data-automation-id="phone-whatsapp-opt-in"]').checked).toBe(false);
  });

  it('does not tick "I have a preferred name"', async () => {
    load('workday-info.html');
    await prepare();
    expect(el<HTMLInputElement>('input[name="preferredCheck"]').checked).toBe(false);
  });
});

describe('emulateWorkday', () => {
  it('emulation only swaps captured states', () => {
    load('workday-info.html');
    el<HTMLButtonElement>('#phoneNumber--phoneType').click();
    expect(document.querySelectorAll('[role="option"]').length).toBe(0);

    const source = el<HTMLButtonElement>('#source--source');
    source.click();
    const agency = Array.from(document.querySelectorAll('[role="option"]')).find((option) => option.textContent?.trim() === 'Agency');
    expect(agency).toBeDefined();
    (agency as HTMLElement).click();
    expect(source.textContent).toBe('Select One');
    expect(document.querySelector('[data-automation-id="selectedItemList"] [id^="pill-"]')).toBeNull();
  });

  it('a pick commits only from a click inside the leaf node', () => {
    load('workday-experience-rows.html');
    const search = el<HTMLInputElement>('[data-automation-id="formField-school"] input');
    search.value = 'Sanford';
    search.focus();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    const row = Array.from(document.querySelectorAll('[role="option"][data-automation-id="menuItem"]')).find(
      (option) => option.textContent?.trim() === 'Sanford Medical Center',
    ) as HTMLElement;
    row.click();
    expect(document.querySelector('[data-automation-id="formField-school"] [id^="pill-"]')).toBeNull();
    expect(row.isConnected).toBe(true);
    el<HTMLElement>('[aria-label="Sanford Medical Center not checked"] [data-automation-id="promptLeafNode"]').click();
    expect(el('[data-automation-id="formField-school"] [id^="pill-"]').getAttribute('aria-label')).toBe(
      'Sanford Medical Center, press delete to clear value.',
    );
    expect(document.querySelector('[data-automation-id="promptLeafNode"]')).toBeNull();
    expect(search.value).toBe('');
  });

  it('a Field of Study search commits its one result with no list', () => {
    load('workday-experience-rows.html');
    const search = el<HTMLInputElement>('[data-automation-id="formField-fieldOfStudy"] input');
    search.focus();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    expect(document.querySelectorAll('[role="option"][data-automation-id="menuItem"]')).toHaveLength(0);
    expect(el('[data-automation-id="formField-fieldOfStudy"] [id^="pill-"]').getAttribute('aria-label')).toBe(
      'Computer and Information Science, press delete to clear value.',
    );
  });

  it('a Websites Add inserts a new empty numbered panel each time', () => {
    load('workday-websites.html');
    const add = el<HTMLButtonElement>('[aria-labelledby="Websites-section"] [data-automation-id="add-button"]');
    add.click();
    add.click();
    const panels = Array.from(document.querySelectorAll('[aria-labelledby="Websites-section"] [role="group"]'));
    expect(panels.map((panel) => panel.querySelector('h5')?.textContent)).toEqual(['Websites 1', 'Websites 2', 'Websites 3']);
    const inputs = panels.map((panel) => panel.querySelector('input') as HTMLInputElement);
    expect(new Set(inputs.map((input) => input.id)).size).toBe(3);
    expect(inputs.map((input) => input.value)).toEqual(['', '', '']);
    expect(panels.every((panel) => panel.nextElementSibling !== null)).toBe(true);
  });

  it('an Add inserts the captured empty row only while the section has none', () => {
    load('workday-experience.html');
    const add = el<HTMLButtonElement>('[aria-labelledby="Work-Experience-section"] [data-automation-id="add-button"]');
    add.click();
    expect(document.querySelectorAll('[data-automation-id="formField-jobTitle"]')).toHaveLength(1);
    add.click();
    expect(document.querySelectorAll('[data-automation-id="formField-jobTitle"]')).toHaveLength(1);
    el<HTMLButtonElement>('[aria-labelledby="Certifications-section"] [data-automation-id="add-button"]').click();
    expect(document.querySelectorAll('[aria-labelledby="Certifications-section"] [role="group"]')).toHaveLength(0);
  });
});
