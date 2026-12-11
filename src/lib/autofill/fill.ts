import type { FieldKind, FillOutcome, FillValue } from '../types';
import { resolveOptionLabel } from './labels';
import { listboxesOf } from './listbox';
import { offeredOptions } from './scan';

const OPTION_WAIT_MS = 1500;
const OPTION_POLL_MS = 25;
export const OPTION_NOT_FOUND: FillOutcome = { ok: false, reason: 'Option not found in list' };
const NO_RESUME: FillOutcome = { ok: false, reason: 'No resume selected' };
const NOT_ACCEPTED: FillOutcome = { ok: false, reason: 'Value was not accepted' };
export const WRONG_VALUE: FillOutcome = { ok: false, reason: 'Value does not fit this field' };

export function normalize(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

// Exact match first, then case-insensitive; never a partial match
function pickMatch<Item>(items: Item[], wanted: string, textOf: (item: Item) => string): Item | null {
  const target = normalize(wanted);
  const exact = items.find((item) => normalize(textOf(item)) === target);
  if (exact !== undefined) return exact;
  const lower = target.toLowerCase();
  return items.find((item) => normalize(textOf(item)).toLowerCase() === lower) ?? null;
}

// Spellings to try in order: the value, then its alternatives
function choiceTexts(value: FillValue): string[] | null {
  if (value.kind === 'option') return [value.option];
  if (value.kind === 'text') return [value.text, ...(value.alternatives ?? [])];
  return null;
}

// First match of each wanted spelling in turn, using the exact then case-insensitive rules
function pickFirstMatch<Item>(items: Item[], wanted: string[], textOf: (item: Item) => string): Item | null {
  for (const text of wanted) {
    const match = pickMatch(items, text, textOf);
    if (match !== null) return match;
  }
  return null;
}

export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

export function fire(el: Element, type: string): void {
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

const KEY_CODES = { Enter: 13, Escape: 27 } as const;

// The keydown, keypress and keyup a real key press sends, with key, code, keyCode and which set
export function pressKey(el: Element, key: keyof typeof KEY_CODES): void {
  const keyCode = KEY_CODES[key];
  for (const type of ['keydown', 'keypress', 'keyup']) {
    el.dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true }));
  }
}

// The pointer and mouse events a real click sends, which open most custom dropdowns
export function mouseSequence(el: Element): void {
  for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
    const init = { bubbles: true, cancelable: true, composed: true, view: window };
    const event = type === 'pointerdown' && typeof PointerEvent !== 'undefined' ? new PointerEvent(type, init) : new MouseEvent(type, init);
    el.dispatchEvent(event);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Line endings are normalized by the browser, and an email input trims its value
function sameText(el: HTMLInputElement | HTMLTextAreaElement, actual: string, wanted: string): boolean {
  const clean = (text: string) => (el instanceof HTMLInputElement && el.type === 'email' ? text.trim() : text).replace(/\r\n/g, '\n');
  return clean(actual) === clean(wanted);
}

export function fillTextLike(el: HTMLInputElement | HTMLTextAreaElement, text: string): FillOutcome {
  setNativeValue(el, text);
  fire(el, 'input');
  fire(el, 'change');
  fire(el, 'blur');
  return sameText(el, el.value, text) ? { ok: true } : NOT_ACCEPTED;
}

function fillSelect(el: HTMLSelectElement, wanted: string[]): FillOutcome {
  const options = Array.from(el.options);
  const option = pickFirstMatch(options, wanted, (o) => o.textContent ?? '') ?? pickFirstMatch(options, wanted, (o) => o.value);
  if (!option) return OPTION_NOT_FOUND;
  setNativeValue(el, option.value);
  fire(el, 'input');
  fire(el, 'change');
  return { ok: true };
}

function fillRadio(members: Element[], wanted: string[]): FillOutcome {
  const radios = members.filter((m): m is HTMLInputElement => m instanceof HTMLInputElement);
  const match = pickFirstMatch(radios, wanted, resolveOptionLabel);
  if (!match) return OPTION_NOT_FOUND;
  if (!match.checked) match.click();
  return { ok: true };
}

function fillCheckboxes(members: Element[], wanted: string[]): FillOutcome {
  const boxes = members.filter((m): m is HTMLInputElement => m instanceof HTMLInputElement);
  const chosen = new Set<HTMLInputElement>();
  for (const label of wanted) {
    const match = pickMatch(boxes, label, resolveOptionLabel);
    if (!match) return OPTION_NOT_FOUND;
    chosen.add(match);
  }
  // Only ticks, so boxes the user ticked stay ticked
  for (const box of chosen) {
    if (!box.checked) box.click();
  }
  return { ok: true };
}

// Only ticks, never unticks a box the user ticked
function fillCheckbox(box: HTMLInputElement, checked: boolean): FillOutcome {
  if (checked && !box.checked) box.click();
  return { ok: true };
}

function fillFile(el: HTMLInputElement, file: File | undefined): FillOutcome {
  if (!file) return NO_RESUME;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  el.files = transfer.files;
  fire(el, 'input');
  fire(el, 'change');
  return { ok: true };
}

// Options inside the field's listboxes, or options that appeared after the dropdown was opened
export function candidateOptions(el: Element, before: Set<Element>): Element[] {
  const inListbox = listboxesOf(el).flatMap(offeredOptions);
  if (inListbox.length > 0) return inListbox;
  return offeredOptions(el.ownerDocument).filter((option) => !before.has(option));
}

// Opens the list and waits for an option matching any of the spellings; null when none shows up
async function findComboboxOption(el: Element, before: Set<Element>, wanted: string[]): Promise<Element | null> {
  const deadline = Date.now() + OPTION_WAIT_MS;
  for (;;) {
    const match = pickFirstMatch(candidateOptions(el, before), wanted, (option) => option.textContent ?? '');
    if (match) return match;
    if (Date.now() >= deadline) return null;
    await sleep(OPTION_POLL_MS);
  }
}

async function fillCombobox(el: Element, wanted: string[]): Promise<FillOutcome> {
  const before = new Set(el.ownerDocument.querySelectorAll('[role="option"]'));
  const priorText = el instanceof HTMLInputElement ? el.value : '';
  mouseSequence(el);
  // An input is filtered by typing each spelling in turn; any other trigger just lists its options
  const typed = el instanceof HTMLInputElement ? wanted : [null];
  for (const text of typed) {
    if (el instanceof HTMLInputElement && text !== null) {
      setNativeValue(el, text);
      fire(el, 'input');
    }
    const match = await findComboboxOption(el, before, wanted);
    if (match) {
      mouseSequence(match);
      return { ok: true };
    }
  }
  if (el instanceof HTMLInputElement) {
    setNativeValue(el, priorText);
    fire(el, 'input');
  }
  pressKey(el, 'Escape');
  return OPTION_NOT_FOUND;
}

// Types a value into a field's own elements; only those elements and role=option items of its listbox are ever clicked
export async function fillElement(els: Element[], kind: FieldKind, value: FillValue, resumeFile?: File): Promise<FillOutcome> {
  const first = els[0];
  if (!first?.isConnected) return { ok: false, reason: 'Field not found on page' };
  switch (kind) {
    case 'file':
      if (value.kind !== 'resume') return WRONG_VALUE;
      return first instanceof HTMLInputElement ? fillFile(first, resumeFile) : WRONG_VALUE;
    case 'radio': {
      const wanted = choiceTexts(value);
      return wanted === null ? WRONG_VALUE : fillRadio(els, wanted);
    }
    case 'checkbox':
    case 'checkboxGroup':
      if (value.kind === 'check') return kind === 'checkbox' && first instanceof HTMLInputElement ? fillCheckbox(first, value.checked) : WRONG_VALUE;
      if (value.kind === 'options') return fillCheckboxes(els, value.options);
      return value.kind === 'option' ? fillCheckboxes(els, [value.option]) : WRONG_VALUE;
    case 'select': {
      const wanted = choiceTexts(value);
      return wanted === null || !(first instanceof HTMLSelectElement) ? WRONG_VALUE : fillSelect(first, wanted);
    }
    case 'combobox': {
      const wanted = choiceTexts(value);
      return wanted === null ? WRONG_VALUE : fillCombobox(first, wanted);
    }
    case 'monthYear':
      // Only the Workday module fills month and year groups
      return WRONG_VALUE;
    default:
      if (value.kind !== 'text') return WRONG_VALUE;
      return first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement ? fillTextLike(first, value.text) : WRONG_VALUE;
  }
}
