import { isYearMonth } from '../../profile/dates';
import type { EducationEntry, FieldKind, FillOutcome, FillValue, FrameReport, Profile, ScannedField, WorkEntry } from '../../types';
import { fillElement, normalize } from '../fill';
import { idFor, optionText, PLACEHOLDER_OPTION } from '../scan';
import { fillWidget, PILL, waitFor, workdayLabel } from './widgets';

// The Work Experience, Education and Websites sections, the only ones whose rows are filled
export const ROW_SECTIONS = [
  '[role="group"][aria-labelledby="Work-Experience-section"]',
  '[role="group"][aria-labelledby="Education-section"]',
  '[role="group"][aria-labelledby="Websites-section"]',
].join(', ');
const ADD_BUTTON = 'button[data-automation-id="add-button"]';
const ADD_WAIT_MS = 3000;
const BAD_DATE = 'Profile date is not YYYY-MM';
const NO_END = 'No end date in your profile';
const NOT_IN_PROFILE = 'already on the page, not in your profile';
const NO_ROW = 'could not add a row';
const CHECK_ROWS = 'check the rows on the page';
const FAILED: FillOutcome = { ok: false, reason: 'Could not fill this field' };

type RowFieldKind = 'text' | 'textarea' | 'checkbox' | 'date' | 'picker' | 'dropdown';
// What a row field gets from its entry: a value to fill, a reason to check it, or nothing
type Want = { fill: FillValue } | { check: string } | null;

interface RowField<E> {
  name: string; // the formField-<name> inside the row
  kind: RowFieldKind;
  want: (entry: E) => Want;
}

interface Section<E> {
  heading: string; // the aria-labelledby of the section
  name: string; // the row label in the report, "Work 1"
  fields: RowField<E>[];
  belongs: (row: Row, entry: E) => boolean;
  // A non-empty row that matches nothing and could be an entry's own half-filled row, so no Add is clicked
  blocksAdd?: (row: Row) => boolean;
  // Rows that match no entry are the owner's own and are not reported
  othersAreFine?: boolean;
}

interface Row {
  panel: Element;
  fields: Array<{ name: string; kind: RowFieldKind; id: string; label: string; els: Element[] }>;
}

export interface RowsResult {
  report: FrameReport;
  owned: Set<Element>;
  elements: Map<string, Element[]>;
}

function text(value: string): Want {
  return value.trim() ? { fill: { kind: 'text', text: value.trim() } } : null;
}

function date(value: string): Want {
  return isYearMonth(value) ? { fill: { kind: 'text', text: value } } : { check: BAD_DATE };
}

const WORK: Section<WorkEntry> = {
  heading: 'Work-Experience-section',
  name: 'Work',
  fields: [
    { name: 'jobTitle', kind: 'text', want: (e) => text(e.title) },
    { name: 'companyName', kind: 'text', want: (e) => text(e.company) },
    { name: 'location', kind: 'text', want: (e) => text(e.location) },
    { name: 'currentlyWorkHere', kind: 'checkbox', want: (e) => (e.end === null ? { fill: { kind: 'check', checked: true } } : null) },
    { name: 'startDate', kind: 'date', want: (e) => date(e.start) },
    { name: 'endDate', kind: 'date', want: (e) => (e.end === null ? null : date(e.end)) },
    { name: 'roleDescription', kind: 'textarea', want: (e) => text(e.description) },
  ],
  belongs: (row, e) => same(rowValue(row, 'companyName'), e.company) && same(rowValue(row, 'jobTitle'), e.title),
};

const EDUCATION: Section<EducationEntry> = {
  heading: 'Education-section',
  name: 'Education',
  fields: [
    { name: 'school', kind: 'picker', want: (e) => text(e.school) },
    { name: 'degree', kind: 'dropdown', want: (e) => (e.degree.trim() ? { fill: { kind: 'option', option: e.degree.trim() } } : null) },
    { name: 'fieldOfStudy', kind: 'picker', want: (e) => text(e.field) },
    { name: 'firstYearAttended', kind: 'date', want: (e) => date(e.start) },
    // A degree still in progress has no end year to give (M16)
    { name: 'lastYearAttended', kind: 'date', want: (e) => (e.end === null ? { check: NO_END } : date(e.end)) },
  ],
  // By the school pill; with no pill (a missed pick) by Degree, plus the From year when the row has one
  belongs: (row, e) => {
    const school = rowValue(row, 'school');
    if (school !== '') return same(school, e.school);
    const from = rowValue(row, 'firstYearAttended');
    return rowValue(row, 'degree') !== '' && same(rowValue(row, 'degree'), e.degree) && (from === '' || same(from, e.start.slice(0, 4)));
  },
  blocksAdd: (row) => rowValue(row, 'school') === '',
};

const WEBSITES: Section<string> = {
  heading: 'Websites-section',
  name: 'Website',
  fields: [{ name: 'url', kind: 'text', want: (url) => text(url) }],
  belongs: (row, url) => urlKey(rowValue(row, 'url')) === urlKey(url),
  othersAreFine: true,
};

const FIELD_KINDS: Record<RowFieldKind, FieldKind> = {
  text: 'text',
  textarea: 'textarea',
  checkbox: 'checkbox',
  date: 'monthYear',
  picker: 'combobox',
  dropdown: 'combobox',
};

const ELEMENT_OF: Record<Exclude<RowFieldKind, 'date'>, string> = {
  text: 'input',
  textarea: 'textarea',
  checkbox: 'input[type="checkbox"]',
  picker: 'input',
  dropdown: 'button[aria-haspopup="listbox"]',
};

// Rows are the section's panels, counted in order; the counters in field ids are not row numbers
function panels(section: Element): Element[] {
  return Array.from(section.querySelectorAll('[role="group"]')).filter((group) => group.getAttribute('aria-labelledby')?.endsWith('-panel'));
}

function readRow<E>(panel: Element, section: Section<E>): Row {
  const fields: Row['fields'] = [];
  for (const { name, kind } of section.fields) {
    const container = panel.querySelector(`[data-automation-id="formField-${name}"]`);
    if (!container) continue;
    const els = kind === 'date' ? Array.from(container.querySelectorAll('input')) : [container.querySelector(ELEMENT_OF[kind])].filter((el) => el !== null);
    const first = els[0];
    if (!first) continue;
    fields.push({ name, kind, id: `row-${idFor(first)}`, label: workdayLabel(first) ?? name, els });
  }
  return { panel, fields };
}

// What a row field shows: typed text, the chosen pill, the dropdown's text unless it is "Select One", or "yes" when ticked
function shown(field: Row['fields'][number]): string {
  const first = field.els[0];
  switch (field.kind) {
    case 'checkbox':
      return first instanceof HTMLInputElement && first.checked ? 'yes' : '';
    case 'picker': {
      const pill = first?.closest('[data-automation-id^="formField-"]')?.querySelector(PILL);
      return pill ? optionText(pill) : '';
    }
    case 'dropdown': {
      const value = first ? optionText(first) : '';
      return PLACEHOLDER_OPTION.test(value) ? '' : value;
    }
    default:
      return field.els
        .map((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value.trim() : ''))
        .filter(Boolean)
        .join(' ');
  }
}

function isEmpty(row: Row): boolean {
  return row.fields.every((field) => shown(field) === '');
}

function same(a: string, b: string): boolean {
  return normalize(a).toLowerCase() === normalize(b).toLowerCase();
}

// Trimmed text, read as https:// when it names no scheme
function withScheme(value: string): string {
  const trimmed = value.trim();
  return trimmed === '' || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

// A URL with its scheme and host lowercased, http read as https and no trailing slash; text that is not a URL is only trimmed
function urlKey(value: string): string {
  const full = withScheme(value);
  let url: URL;
  try {
    url = new URL(full);
  } catch {
    return full.replace(/\/$/, '');
  }
  const scheme = url.protocol === 'http:' ? 'https:' : url.protocol;
  return `${scheme}//${url.host}${url.pathname}${url.search}${url.hash}`.replace(/\/$/, '');
}

// What the named field of a row shows; '' when the row has no such field
function rowValue(row: Row, name: string): string {
  const field = row.fields.find((f) => f.name === name);
  return field ? shown(field) : '';
}

async function fillRow<E>(row: Row, entry: E, rowName: string, section: Section<E>, report: FrameReport): Promise<void> {
  for (const field of row.fields) {
    if (shown(field) !== '') continue;
    const want = section.fields.find((f) => f.name === field.name)?.want(entry) ?? null;
    if (!want) continue;
    const label = `${rowName}: ${field.label}`;
    if ('check' in want) {
      report.toCheck.push({ id: field.id, label, section: rowName, kind: FIELD_KINDS[field.kind], reason: want.check });
      continue;
    }
    const scanned: ScannedField = {
      id: field.id,
      label,
      kind: FIELD_KINDS[field.kind],
      options: [],
      required: false,
      maxLength: null,
      hasValue: false,
      section: rowName,
      typeable: field.kind !== 'dropdown',
    };
    const outcome = await (fillWidget(scanned, field.els, want.fill) ?? fillElement(field.els, scanned.kind, want.fill)).catch(() => FAILED);
    if (outcome.ok) report.filled.push({ id: field.id, label, section: rowName, kind: scanned.kind, source: 'rule' });
    else report.toCheck.push({ id: field.id, label, section: rowName, kind: scanned.kind, reason: outcome.reason });
  }
}

// Matches rows to entries, clicks Add only for entries left without a row, then fills each row's empty fields
async function fillSection<E>(doc: Document, section: Section<E>, entries: E[], result: RowsResult): Promise<void> {
  const container = doc.querySelector(`[role="group"][aria-labelledby="${section.heading}"]`);
  if (!container) return;
  const { report } = result;
  const assigned = new Map<Element, E>();
  const unplaced = [...entries];
  const emptyPanels: Element[] = [];
  let addBlocked = false;

  for (const [position, panel] of panels(container).entries()) {
    const row = readRow(panel, section);
    if (isEmpty(row)) {
      emptyPanels.push(panel);
      continue;
    }
    const index = unplaced.findIndex((entry) => section.belongs(row, entry));
    const entry = unplaced[index];
    if (entry === undefined) {
      if (!section.othersAreFine) {
        report.toCheck.push({ id: row.fields[0]?.id ?? '', label: `${section.name} ${position + 1}`, section: section.name, reason: NOT_IN_PROFILE });
      }
      addBlocked ||= section.blocksAdd?.(row) ?? false;
      continue;
    }
    assigned.set(panel, entry);
    unplaced.splice(index, 1);
  }

  const waiting = unplaced.splice(emptyPanels.length);
  unplaced.forEach((entry, i) => assigned.set(emptyPanels[i] as Element, entry));

  if (addBlocked) {
    const count = panels(container).length;
    waiting.forEach((_, j) => report.toCheck.push({ id: '', label: `${section.name} ${count + j + 1}`, section: section.name, reason: CHECK_ROWS }));
  }
  const toAdd = addBlocked ? [] : waiting;

  // workday-notes.md: one add-button per section, with no type attribute, so it is found by its automation id only
  const add = container.querySelector(ADD_BUTTON);
  for (let i = 0; i < toAdd.length; i++) {
    const before = panels(container);
    let added: Element | null = null;
    if (add instanceof HTMLElement) {
      add.click();
      added = await waitFor(() => panels(container).find((panel) => !before.includes(panel)) ?? null, ADD_WAIT_MS);
    }
    if (!added) {
      toAdd.slice(i).forEach((_, j) => {
        report.toCheck.push({ id: '', label: `${section.name} ${before.length + j + 1}`, section: section.name, reason: NO_ROW });
      });
      break;
    }
    assigned.set(added, toAdd[i] as E);
  }

  for (const [position, panel] of panels(container).entries()) {
    const row = readRow(panel, section);
    for (const field of row.fields) {
      result.elements.set(field.id, field.els);
      field.els.forEach((el) => result.owned.add(el));
    }
    const entry = assigned.get(panel);
    if (entry !== undefined) await fillRow(row, entry, `${section.name} ${position + 1}`, section, report);
  }
}

// The profile's links in order, each with a scheme, without blanks or repeats
function links(profile: Profile): string[] {
  const { linkedin, github, portfolio } = profile.links;
  const kept: string[] = [];
  for (const link of [linkedin, github, portfolio].map(withScheme)) {
    if (link && !kept.some((other) => urlKey(other) === urlKey(link))) kept.push(link);
  }
  return kept;
}

// Fills Work Experience, Education and Websites rows from the profile without a model call
export async function fillRows(doc: Document, profile: Profile): Promise<RowsResult> {
  const result: RowsResult = { report: { filled: [], toCheck: [], questions: [] }, owned: new Set(), elements: new Map() };
  await fillSection(doc, WORK, profile.work, result);
  await fillSection(doc, EDUCATION, profile.education, result);
  await fillSection(doc, WEBSITES, links(profile), result);
  return result;
}
