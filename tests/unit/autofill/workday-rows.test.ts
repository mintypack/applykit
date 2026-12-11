import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareFrame, showField } from '../../../src/lib/autofill/frame';
import { fillRows } from '../../../src/lib/autofill/workday/rows';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';
import type { EducationEntry, FrameReport, Profile, WorkEntry } from '../../../src/lib/types';
import { emulateWorkday } from '../../helpers/workday-emulation';

const FIXTURES = resolve(__dirname, '../../fixtures/forms');
const captures: Record<string, string> = Object.fromEntries(
  readdirSync(FIXTURES)
    .filter((name) => name.startsWith('workday-') && name.endsWith('.html'))
    .map((name) => [name, readFileSync(resolve(FIXTURES, name), 'utf8')]),
);

const JOB_A: WorkEntry = { company: 'Initech', title: 'Software Engineer', location: 'Remote', start: '2021-03', end: '2023-06', description: 'Built tools' };
const JOB_B: WorkEntry = { company: 'Globex', title: 'Intern', location: 'Springfield', start: '2020-05', end: '2020-08', description: 'Fixed bugs' };
const JOB_C: WorkEntry = { company: 'Hooli', title: 'Tester', location: '', start: '2019-01', end: '2019-06', description: '' };
const DEGREE: EducationEntry = {
  school: 'Sanford Medical Center',
  degree: 'Bachelor of Science',
  field: 'Computer Science',
  start: '2016-09',
  end: '2020-05',
  gpa: '',
};

const WORK_SECTION = '[aria-labelledby="Work-Experience-section"]';
const EDUCATION_SECTION = '[aria-labelledby="Education-section"]';
const WEBSITES_SECTION = '[aria-labelledby="Websites-section"]';
const LEAF = '[data-automation-id="menuItem"] [data-automation-id="promptLeafNode"]';
const NEVER_IDS = ['delete-file', 'select-files', 'dateIcon', 'pageFooterBackButton', 'pageFooterNextButton', 'backToJobPosting'];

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

function input(selector: string): HTMLInputElement {
  return el<HTMLInputElement>(selector);
}

// Text typed into a captured row before the run, standing for a resume parse
function type(selector: string, text: string): void {
  input(selector).value = text;
}

function profileWith(work: WorkEntry[], education: EducationEntry[] = []): Profile {
  return { ...EMPTY_PROFILE, work, education };
}

function profileWithLinks(links: Partial<Profile['links']>): Profile {
  return { ...EMPTY_PROFILE, links: { ...EMPTY_PROFILE.links, ...links } };
}

// The URL of each Websites row, in order
function urls(): string[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(`${WEBSITES_SECTION} [name="url"]`)).map((url) => url.value);
}

async function run(profile: Profile): Promise<Awaited<ReturnType<typeof fillRows>>> {
  const result = fillRows(document, profile);
  await vi.runAllTimersAsync();
  return result;
}

function addClicks(section: string): number {
  return clicks.filter((target) => target.matches(`${section} [data-automation-id="add-button"]`)).length;
}

function filledLabels(report: FrameReport): string[] {
  return report.filled.map((item) => item.label);
}

function checks(report: FrameReport): string[] {
  return report.toCheck.map((item) => `${item.label}: ${item.reason}`);
}

// A Workday that ignores the pick: the leaf click is recorded and reaches nothing on the page
function ignorePick(event: Event): void {
  if (!(event.target instanceof Element) || !event.target.closest(LEAF)) return;
  clicks.push(event.target);
  event.stopPropagation();
}

function clickedText(selector: string): string[] {
  return clicks.filter((target) => target.matches(selector)).map((target) => (target.textContent ?? '').trim());
}

beforeEach(() => {
  vi.useFakeTimers();
  clicks = [];
  document.addEventListener('click', recordClick, true);
});

afterEach(() => {
  document.removeEventListener('click', recordClick, true);
  window.removeEventListener('click', ignorePick, true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Workday rows', () => {
  it('adds one row per job and degree', async () => {
    load('workday-experience.html');
    const { report } = await run(profileWith([JOB_A], [DEGREE]));
    expect(addClicks(WORK_SECTION)).toBe(1);
    expect(addClicks(EDUCATION_SECTION)).toBe(1);
    expect(document.querySelectorAll('[data-automation-id="formField-jobTitle"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-automation-id="formField-school"]')).toHaveLength(1);
    expect(input('[name="jobTitle"]').value).toBe('Software Engineer');
    expect(input('[name="companyName"]').value).toBe('Initech');
    expect(input('[id$="--startDate-dateSectionMonth-input"]').value).toBe('03');
    expect(input('[id$="--startDate-dateSectionMonth-input"]').getAttribute('data-saved')).toBe('03');
    expect(input('[id$="--startDate-dateSectionYear-input"]').value).toBe('2021');
    expect(input('[id$="--startDate-dateSectionYear-input"]').getAttribute('data-saved')).toBe('2021');
    expect(input('[id$="--endDate-dateSectionMonth-input"]').value).toBe('06');
    expect(input('[id$="--endDate-dateSectionMonth-input"]').getAttribute('data-saved')).toBe('06');
    expect(input('[id$="--endDate-dateSectionYear-input"]').value).toBe('2023');
    expect(input('[id$="--endDate-dateSectionYear-input"]').getAttribute('data-saved')).toBe('2023');
    expect(input('[id$="--firstYearAttended-dateSectionYear-input"]').value).toBe('2016');
    expect(input('[id$="--firstYearAttended-dateSectionYear-input"]').getAttribute('data-saved')).toBe('2016');
    expect(input('[id$="--lastYearAttended-dateSectionYear-input"]').value).toBe('2020');
    expect(input('[id$="--lastYearAttended-dateSectionYear-input"]').getAttribute('data-saved')).toBe('2020');
    expect(clickedText(LEAF)).toEqual(['Sanford Medical Center']);
    expect(clickedText('ul[role="listbox"] [role="option"]')).toEqual(['Bachelor of Science']);
    expect(filledLabels(report)).toEqual(
      expect.arrayContaining([
        'Work 1: Job Title',
        'Work 1: Company',
        'Work 1: From',
        'Work 1: To',
        'Education 1: School or University',
        'Education 1: Degree',
        'Education 1: From',
      ]),
    );
    expect(report.filled.every((item) => item.source === 'rule')).toBe(true);
  });

  it('adds only missing rows', async () => {
    load('workday-experience-rows.html');
    const { report } = await run(profileWith([JOB_A], [DEGREE]));
    expect(addClicks(WORK_SECTION)).toBe(0);
    expect(addClicks(EDUCATION_SECTION)).toBe(0);
    expect(input('[name="jobTitle"]').value).toBe('Software Engineer');
    expect(filledLabels(report)).toContain('Work 1: Job Title');
  });

  it('never clicks Add more than needed', async () => {
    load('workday-experience.html');
    await run(profileWith([JOB_A]));
    expect(addClicks(WORK_SECTION)).toBe(1);
    expect(addClicks(EDUCATION_SECTION)).toBe(0);

    clicks = [];
    load('workday-experience-rows.html');
    await run(profileWith([JOB_A], [DEGREE]));
    expect(addClicks(WORK_SECTION)).toBe(0);
    expect(addClicks(EDUCATION_SECTION)).toBe(0);
  });

  it('stops clicking Add when no row appears', async () => {
    load('workday-experience.html');
    const { report } = await run(profileWith([JOB_A, JOB_B]));
    expect(addClicks(WORK_SECTION)).toBe(2);
    expect(document.querySelectorAll('[data-automation-id="formField-jobTitle"]')).toHaveLength(1);
    expect(checks(report)).toContain('Work 2: could not add a row');

    // A third job still gets no third click
    clicks = [];
    load('workday-experience.html');
    const three = await run(profileWith([JOB_A, JOB_B, JOB_C]));
    expect(addClicks(WORK_SECTION)).toBe(2);
    expect(checks(three.report)).toEqual(expect.arrayContaining(['Work 2: could not add a row', 'Work 3: could not add a row']));
  });

  it('a parsed row for a different job is left alone and reported', async () => {
    load('workday-experience-rows.html');
    type('[name="jobTitle"]', 'Barista');
    type('[name="companyName"]', 'Corner Cafe');
    const { report } = await run(profileWith([JOB_A]));
    expect(input('[name="jobTitle"]').value).toBe('Barista');
    expect(input('[name="companyName"]').value).toBe('Corner Cafe');
    expect(input('[name="location"]').value).toBe('');
    expect(input('[id$="--startDate-dateSectionYear-input"]').value).toBe('');
    expect(checks(report)).toContain('Work 1: already on the page, not in your profile');
    expect(filledLabels(report).filter((label) => label.startsWith('Work'))).toEqual([]);
  });

  it('a matched row out of order is completed from its own entry', async () => {
    load('workday-experience-rows.html');
    type('[name="jobTitle"]', '  intern ');
    type('[name="companyName"]', 'GLOBEX');
    const { report } = await run(profileWith([JOB_A, JOB_B]));
    expect(input('[name="jobTitle"]').value).toBe('  intern ');
    expect(input('[name="location"]').value).toBe('Springfield');
    expect(input('[id$="--startDate-dateSectionYear-input"]').value).toBe('2020');
    expect(el<HTMLTextAreaElement>('[id$="--roleDescription"]').value).toBe('Fixed bugs');
    expect(addClicks(WORK_SECTION)).toBe(1);
    expect(checks(report)).toContain('Work 2: could not add a row');
    expect(filledLabels(report)).not.toContain('Work 1: Job Title');
  });

  it('keeps a filled row field', async () => {
    load('workday-experience-rows.html');
    type('[name="jobTitle"]', 'Software Engineer');
    type('[name="companyName"]', 'Initech');
    type('[name="location"]', 'Typed City');
    const { report } = await run(profileWith([JOB_A]));
    expect(input('[name="location"]').value).toBe('Typed City');
    expect(filledLabels(report)).not.toContain('Work 1: Location');
    expect(filledLabels(report)).toContain('Work 1: Role Description');
  });

  it('current job ticks currently work here and leaves To empty', async () => {
    load('workday-experience-rows.html');
    const { report } = await run(profileWith([{ ...JOB_A, end: null }]));
    expect(input('[name="currentlyWorkHere"]').checked).toBe(true);
    expect(input('[id$="--endDate-dateSectionMonth-input"]').value).toBe('');
    expect(input('[id$="--endDate-dateSectionYear-input"]').value).toBe('');
    expect(filledLabels(report)).toContain('Work 1: I currently work here');
    expect([...filledLabels(report), ...checks(report)].some((text) => text.startsWith('Work 1: To'))).toBe(false);
  });

  it('a past job leaves currently work here unticked', async () => {
    load('workday-experience-rows.html');
    await run(profileWith([JOB_A]));
    expect(input('[name="currentlyWorkHere"]').checked).toBe(false);
  });

  it('a degree with no end leaves To empty and reports it', async () => {
    load('workday-experience-rows.html');
    const { report } = await run(profileWith([], [{ ...DEGREE, end: null }]));
    expect(input('[id$="--lastYearAttended-dateSectionYear-input"]').value).toBe('');
    expect(checks(report)).toContain('Education 1: To (Actual or Expected): No end date in your profile');
  });

  it('degree not in the list goes to check', async () => {
    load('workday-experience-rows.html');
    const { report } = await run(profileWith([], [{ ...DEGREE, degree: 'Bachelor of Magic' }]));
    expect(clickedText('ul[role="listbox"] [role="option"]')).toEqual([]);
    expect(checks(report)).toContain('Education 1: Degree: Option not found in list');
  });

  it('a bad stored date goes to check', async () => {
    load('workday-experience-rows.html');
    const { report } = await run(profileWith([{ ...JOB_A, start: '03/2021', end: '' }]));
    expect(input('[id$="--startDate-dateSectionMonth-input"]').value).toBe('');
    expect(input('[id$="--startDate-dateSectionYear-input"]').value).toBe('');
    expect(checks(report)).toEqual(
      expect.arrayContaining(['Work 1: From: Profile date is not YYYY-MM', 'Work 1: To: Profile date is not YYYY-MM']),
    );
  });

  it('the Add button is found without testing its type', async () => {
    load('workday-experience.html');
    const adds = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-automation-id="add-button"]'));
    expect(adds).toHaveLength(3);
    expect(adds.every((button) => !button.hasAttribute('type') && button.type === 'submit')).toBe(true);
    expect(document.querySelector('form')).toBeNull();
    // happy-dom's own click reads type, so only a read whose direct caller is Applykit's source counts
    const readType = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'type')?.get;
    const callers: string[] = [];
    vi.spyOn(HTMLButtonElement.prototype, 'type', 'get').mockImplementation(function (this: HTMLButtonElement) {
      const frames = (new Error().stack ?? '').split('\n');
      const getter = frames.findIndex((frame) => frame.includes('get type'));
      if (adds.includes(this)) callers.push(frames[getter + 1] ?? '');
      return readType?.call(this) ?? '';
    });
    await run(profileWith([JOB_A]));
    expect(addClicks(WORK_SECTION)).toBe(1);
    expect(callers.length).toBeGreaterThan(0);
    expect(callers.filter((caller) => caller.includes('/src/'))).toEqual([]);
  });

  it('rows are counted by panels, not by id counters', async () => {
    load('workday-experience-rows.html');
    expect(input('[name="jobTitle"]').id).toBe('workExperience-167--jobTitle');
    const { report, elements } = await run(profileWith([JOB_A]));
    const title = report.filled.find((item) => item.label === 'Work 1: Job Title');
    expect(title?.id).toMatch(/^row-/);
    expect(elements.get(title?.id ?? '')).toEqual([input('[name="jobTitle"]')]);
    expect(filledLabels(report).some((label) => label.includes('167'))).toBe(false);
  });

  it('never clicks any other button', async () => {
    load('workday-experience.html');
    await run(profileWith([JOB_A, JOB_B], [DEGREE]));
    const allowed = (target: Element): boolean =>
      target.matches(`${WORK_SECTION} [data-automation-id="add-button"], ${EDUCATION_SECTION} [data-automation-id="add-button"]`) ||
      target.matches('[data-automation-id="formField-degree"] button[aria-haspopup="listbox"]') ||
      target.matches('ul[role="listbox"] [role="option"]') ||
      target.matches(LEAF) ||
      target.matches('[data-automation-id="formField-currentlyWorkHere"] input[type="checkbox"]');
    expect(clicks.length).toBeGreaterThan(0);
    expect(clicks.filter((target) => !allowed(target))).toEqual([]);
    const ids = clicks.map((target) => target.closest('[data-automation-id]')?.getAttribute('data-automation-id'));
    for (const id of NEVER_IDS) expect(ids).not.toContain(id);
    expect(clicks.filter((target) => target.closest('button')?.textContent?.trim() === 'Delete')).toEqual([]);
  });

  it('an education row with no school is matched by degree and From year, and School is retried', async () => {
    load('workday-experience-rows.html');
    // The row as a first run left it: Degree and years set, the School pick missed
    el('[data-automation-id="formField-degree"] button').textContent = 'Bachelor of Science';
    type('[id$="--firstYearAttended-dateSectionYear-input"]', '2016');
    const { report } = await run(profileWith([], [DEGREE]));
    expect(addClicks(EDUCATION_SECTION)).toBe(0);
    expect(clickedText(LEAF)).toEqual(['Sanford Medical Center']);
    expect(input('[id$="--lastYearAttended-dateSectionYear-input"]').value).toBe('2020');
    expect(checks(report).some((text) => text.includes('not in your profile') || text.includes('check the rows'))).toBe(false);
  });

  it('an education row with no school that matches nothing blocks Add', async () => {
    load('workday-experience-rows.html');
    el('[data-automation-id="formField-degree"] button').textContent = 'Master of Arts';
    const { report } = await run(profileWith([], [DEGREE]));
    expect(addClicks(EDUCATION_SECTION)).toBe(0);
    expect(clicks).toEqual([]);
    expect(checks(report)).toEqual(['Education 1: already on the page, not in your profile', 'Education 2: check the rows on the page']);
  });

  it('the Certifications Add button is never clicked', async () => {
    load('workday-experience.html');
    await run(profileWith([JOB_A, JOB_B, JOB_C], [DEGREE, DEGREE]));
    expect(addClicks('[aria-labelledby="Certifications-section"]')).toBe(0);
    load('workday-experience-rows.html');
    await run(profileWith([JOB_A, JOB_B], [DEGREE, DEGREE]));
    expect(addClicks('[aria-labelledby="Certifications-section"]')).toBe(0);
  });
});

describe('Workday websites', () => {
  it('adds and fills a row only for links not on the page', async () => {
    load('workday-websites.html');
    type('[name="url"]', 'https://github.com/ada/');
    const { report } = await run(profileWithLinks({ linkedin: 'https://linkedin.com/in/ada', github: 'http://GitHub.com/ada' }));
    expect(addClicks(WEBSITES_SECTION)).toBe(1);
    expect(urls()).toEqual(['https://github.com/ada/', 'https://linkedin.com/in/ada']);
    expect(filledLabels(report)).toEqual(['Website 2: URL']);
    expect(report.toCheck).toEqual([]);
  });

  it('a website the owner added is left alone and not reported', async () => {
    load('workday-websites.html');
    type('[name="url"]', 'https://blog.example.com');
    const { report } = await run(profileWithLinks({ portfolio: 'https://ada.example.com' }));
    expect(addClicks(WEBSITES_SECTION)).toBe(1);
    expect(urls()).toEqual(['https://blog.example.com', 'https://ada.example.com']);
    expect(report.toCheck).toEqual([]);
  });

  it('an empty row takes the first link and the rest follow in profile order', async () => {
    load('workday-websites.html');
    const links = { linkedin: 'https://linkedin.com/in/ada', github: 'https://github.com/ada', portfolio: 'https://ada.example.com' };
    const { report } = await run(profileWithLinks(links));
    expect(addClicks(WEBSITES_SECTION)).toBe(2);
    expect(urls()).toEqual([links.linkedin, links.github, links.portfolio]);
    expect(filledLabels(report)).toEqual(['Website 1: URL', 'Website 2: URL', 'Website 3: URL']);
  });

  it('a link with no scheme matches its https row, so no Add', async () => {
    load('workday-websites.html');
    type('[name="url"]', 'https://github.com/ada');
    const { report } = await run(profileWithLinks({ github: 'GitHub.com/ada/' }));
    expect(addClicks(WEBSITES_SECTION)).toBe(0);
    expect(urls()).toEqual(['https://github.com/ada']);
    expect(report).toEqual({ filled: [], toCheck: [], questions: [] });
  });

  it('a link with no scheme is filled as https', async () => {
    load('workday-websites.html');
    const { report } = await run(profileWithLinks({ linkedin: 'linkedin.com/in/ada' }));
    expect(urls()).toEqual(['https://linkedin.com/in/ada']);
    expect(filledLabels(report)).toEqual(['Website 1: URL']);
  });

  it('a profile with no links clicks nothing', async () => {
    load('workday-websites.html');
    const { report } = await run(profileWithLinks({ linkedin: '  ' }));
    expect(clicks).toEqual([]);
    expect(urls()).toEqual(['']);
    expect(report).toEqual({ filled: [], toCheck: [], questions: [] });
  });
});

describe('Workday rows in the frame pipeline', () => {
  it('row fields stay out of the generic pipeline and can be shown', async () => {
    load('workday-experience-rows.html');
    const done = prepareFrame({ profile: profileWith([JOB_A]), resumeId: null, getResume: async () => null, scanOptions: { checkGeometry: false } });
    await vi.runAllTimersAsync();
    const { report, pending } = await done;
    expect(pending.map((field) => field.label)).toEqual([]);
    expect(report.filled.map((item) => item.label)).toContain('Work 1: Job Title');
    const title = report.filled.find((item) => item.label === 'Work 1: Job Title');
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    showField(title?.id ?? '');
    expect(scrolled.mock.contexts).toEqual([input('[name="jobTitle"]')]);
  });

  it('website rows stay out of the generic pipeline', async () => {
    load('workday-websites.html');
    const profile = profileWithLinks({ linkedin: 'https://linkedin.com/in/ada' });
    const done = prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions: { checkGeometry: false } });
    await vi.runAllTimersAsync();
    const { report, pending } = await done;
    expect(pending).toEqual([]);
    expect(report.filled.map((item) => item.label)).toEqual(['Website 1: URL']);
    expect(urls()).toEqual(['https://linkedin.com/in/ada']);
  });

  it('a school pick that shows no pill closes the results before the page is scanned', async () => {
    load('workday-experience.html');
    window.addEventListener('click', ignorePick, true);
    // No field of study, so no later picker search closes the school results by chance
    const done = prepareFrame({ profile: profileWith([], [{ ...DEGREE, field: '' }]), resumeId: null, getResume: async () => null, scanOptions: { checkGeometry: false } });
    await vi.runAllTimersAsync();
    const { report, pending } = await done;
    expect(clickedText(LEAF)).toEqual(['Sanford Medical Center']);
    expect(checks(report)).toContain('Education 1: School or University: Check the selection');
    expect(document.querySelector('[data-automation-id="promptLeafNode"]')).toBeNull();
    expect([...report.toCheck, ...pending].filter((item) => item.label === '')).toEqual([]);
  });
});
