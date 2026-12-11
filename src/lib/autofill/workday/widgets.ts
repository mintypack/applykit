import type { FillOutcome, FillValue, ScannedField } from '../../types';
import { fire, mouseSequence, normalize, OPTION_NOT_FOUND, pressKey, setNativeValue, sleep, WRONG_VALUE } from '../fill';
import { resolveLabel, resolveSection } from '../labels';
import { idFor, optionText, type ExtraScan } from '../scan';

// Rows of the multiselect search results whose leaf node may be clicked (workday-notes.md: results are role="option" with data-automation-id="menuItem")
export const PICKER_ROW_IDS = ['menuItem'];

const FORM_FIELD = '[data-automation-id^="formField-"]';
const PICKER = '[data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]';
export const PILL = '[data-automation-id="selectedItemList"] [data-automation-id="menuItem"] [id^="pill-"]';
const LEAF = '[data-automation-id="promptLeafNode"]';
const DATE_GROUP = '[data-automation-id="dateInputWrapper"]';
const MONTH_PART = 'dateSectionMonth-input';
const YEAR_PART = 'dateSectionYear-input';
const UPLOAD = '[data-automation-id="attachments-FileUpload"]';
const UPLOADED_FILE = '[data-automation-id="file-upload-item-name"]';
const ROWS_WAIT_MS = 2000;
const PILL_WAIT_MS = 1000;
const POLL_MS = 25;
const YEAR_MONTH = /^(\d{4})(?:-(\d{2}))?$/;
export const DATE_YOURSELF = 'Enter this date yourself';
const BLOCKS = 'p, div, li, br';
const CHECK_SELECTION: FillOutcome = { ok: false, reason: 'Check the selection' };

// The legend of a Workday form field holding a fieldset, else its first label, without required markers; null outside a form field.
// Block elements in it are kept one space apart.
export function workdayLabel(el: Element): string | null {
  const container = el.closest(FORM_FIELD);
  if (!container) return null;
  const source = container.querySelector('fieldset') ? container.querySelector('fieldset > legend') : container.querySelector('label');
  if (!source) return null;
  const clone = source.cloneNode(true) as Element;
  clone.querySelectorAll('abbr').forEach((marker) => marker.remove());
  clone.querySelectorAll(BLOCKS).forEach((block) => block.after(' '));
  const text = (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text || null;
}

function isRequired(els: Element[]): boolean {
  return els.some((el) => el.getAttribute('aria-required') === 'true');
}

// A field on els; its section is read from anchor, outside any group of the widget's own
function field(els: Element[], anchor: Element, props: Pick<ScannedField, 'kind' | 'hasValue' | 'typeable'>): ScannedField {
  const first = els[0] as Element;
  const label = workdayLabel(first) ?? resolveLabel(first);
  return {
    id: idFor(first),
    label,
    options: [],
    required: isRequired(els),
    maxLength: null,
    section: resolveSection(anchor, label),
    ...props,
  };
}

function isMonthYear(parts: Element[]): boolean {
  return parts.every((part) => [MONTH_PART, YEAR_PART].includes(part.getAttribute('data-automation-id') ?? ''));
}

// Workday widgets the generic scan cannot handle: multiselect pickers, month and year dates and the resume upload
export function scanExtra(doc: Document): ExtraScan {
  const fields: ScannedField[] = [];
  const elements = new Map<string, Element[]>();
  const owned = new Set<Element>();
  const add = (scanned: ScannedField, els: Element[]): void => {
    fields.push(scanned);
    elements.set(scanned.id, els);
    els.forEach((el) => owned.add(el));
  };

  // The bare text input beside each dropdown button is part of that dropdown
  for (const button of Array.from(doc.querySelectorAll('button[aria-haspopup="listbox"]'))) {
    const next = button.nextElementSibling;
    if (next instanceof HTMLInputElement && next.type === 'text' && !next.id) owned.add(next);
  }

  for (const picker of Array.from(doc.querySelectorAll(PICKER))) {
    const input = picker.querySelector('input');
    if (!input) continue;
    add(field([input], input, { kind: 'combobox', typeable: true, hasValue: picker.querySelector(PILL) !== null }), [input]);
  }

  for (const group of Array.from(doc.querySelectorAll(DATE_GROUP))) {
    const parts = Array.from(group.querySelectorAll('input'));
    if (parts.length === 0) continue;
    const hasValue = parts.some((part) => part.value.trim() !== '');
    add(field(parts, group.parentElement ?? group, { kind: isMonthYear(parts) ? 'monthYear' : 'date', typeable: true, hasValue }), parts);
  }

  for (const upload of Array.from(doc.querySelectorAll(UPLOAD))) {
    const input = upload.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) continue;
    const hasValue = upload.querySelector(UPLOADED_FILE) !== null || (input.files?.length ?? 0) > 0;
    const scanned = field([input], input, { kind: 'file', typeable: false, hasValue });
    // The upload's own label reads "Upload a file"; the section heading ("Resume/CV") names what it takes
    const heading = resolveSection(input, '');
    add(heading ? { ...scanned, label: heading, section: resolveSection(input, heading) } : scanned, [input]);
  }

  return { fields, elements, owned };
}

// Why a field must be left to the owner, or null; a date group with parts other than month and year
export function ownerOnlyReason(scanned: ScannedField, els: Element[]): string | null {
  return scanned.kind !== 'monthYear' && els[0]?.closest(DATE_GROUP) ? DATE_YOURSELF : null;
}

export async function waitFor<T>(find: () => T | null, ms: number): Promise<T | null> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found !== null) return found;
    if (Date.now() >= deadline) return null;
    await sleep(POLL_MS);
  }
}

function pickerRows(doc: Document): Element[] {
  return Array.from(doc.querySelectorAll('[role="option"]')).filter((row) => PICKER_ROW_IDS.includes(row.getAttribute('data-automation-id') ?? ''));
}

// The one row whose text equals the wanted text, exactly and then ignoring case; several equal rows give none
function uniqueRow(rows: Element[], wanted: string): Element | null {
  const target = normalize(wanted);
  const tests = [(text: string) => text === target, (text: string) => text.toLowerCase() === target.toLowerCase()];
  for (const test of tests) {
    const found = rows.filter((row) => test(normalize(optionText(row))));
    if (found.length > 0) return found.length === 1 ? (found[0] ?? null) : null;
  }
  return null;
}

// True when text equals the wanted text, exactly or ignoring case, as uniqueRow compares rows
export function sameText(text: string, wanted: string): boolean {
  return normalize(text).toLowerCase() === normalize(wanted).toLowerCase();
}

async function fillPicker(input: HTMLInputElement, picker: Element, wanted: string): Promise<FillOutcome> {
  const doc = input.ownerDocument;
  const before = new Set(pickerRows(doc));
  const pillsBefore = new Set(picker.querySelectorAll(PILL));
  const newPill = (): Element | null => Array.from(picker.querySelectorAll(PILL)).find((pill) => !pillsBefore.has(pill)) ?? null;
  input.focus();
  setNativeValue(input, wanted);
  fire(input, 'input');
  // Workday runs the search on a full Enter key press in this input (workday-notes.md)
  pressKey(input, 'Enter');
  const shown = await waitFor((): { pill: Element } | { rows: Element[] } | null => {
    const pill = newPill();
    if (pill) return { pill };
    const rows = pickerRows(doc).filter((row) => !before.has(row));
    return rows.length > 0 ? { rows } : null;
  }, ROWS_WAIT_MS);

  // Enter can pick a single result itself with no list shown (workday-notes.md); that pill stays, and other text is left to check
  if (shown && 'pill' in shown) return sameText(optionText(shown.pill), wanted) ? { ok: true } : CHECK_SELECTION;

  const leaves = (shown?.rows ?? []).filter((row) => row.querySelector(LEAF) !== null);
  const leaf = uniqueRow(leaves, wanted)?.querySelector(LEAF) ?? null;
  if (!leaf) {
    pressKey(input, 'Escape');
    setNativeValue(input, '');
    fire(input, 'input');
    return OPTION_NOT_FOUND;
  }
  // Workday commits a pick on a click inside the row's leaf node, not on the row (workday-notes.md)
  mouseSequence(leaf);
  const pill = await waitFor(newPill, PILL_WAIT_MS);
  if (pill) return { ok: true };
  // A pick that shows no pill may leave the results open, and their rows would be scanned as fields
  pressKey(input, 'Escape');
  return CHECK_SELECTION;
}

// Workday saves a date part when it loses focus (focusout), which a plain blur event never triggers (workday-notes.md)
function typeDatePart(input: HTMLInputElement, text: string): void {
  input.focus();
  setNativeValue(input, text);
  fire(input, 'input');
}

function fillMonthYear(parts: Element[], value: FillValue): FillOutcome {
  const date = value.kind === 'text' ? YEAR_MONTH.exec(value.text.trim()) : null;
  if (!date) return WRONG_VALUE;
  const [, year, month] = date;
  const part = (id: string) => parts.find((el): el is HTMLInputElement => el instanceof HTMLInputElement && el.getAttribute('data-automation-id') === id);
  const monthInput = part(MONTH_PART);
  const yearInput = part(YEAR_PART);
  if ((monthInput && !month) || !year) return WRONG_VALUE;
  if (monthInput && month) typeDatePart(monthInput, month);
  if (yearInput) typeDatePart(yearInput, year);
  // Leaving the last part is what saves it
  (yearInput ?? monthInput)?.blur();
  return { ok: true };
}

// Fills a field the Workday module owns; null for any other field, which the generic fill then handles
export function fillWidget(scanned: ScannedField, els: Element[], value: FillValue): Promise<FillOutcome> | null {
  const first = els[0];
  if (!first) return null;
  const reason = ownerOnlyReason(scanned, els);
  if (reason) return Promise.resolve({ ok: false, reason });
  if (scanned.kind === 'monthYear') return Promise.resolve(fillMonthYear(els, value));
  const picker = first.closest(PICKER);
  if (!picker || !(first instanceof HTMLInputElement)) return null;
  const wanted = value.kind === 'text' ? value.text : value.kind === 'option' ? value.option : null;
  return wanted === null ? Promise.resolve(WRONG_VALUE) : fillPicker(first, picker, wanted);
}
