import type { FieldKind, FillOutcome, FillValue } from '../types';
import { resolveOptionLabel } from './labels';
import { plainName } from './states';
import { listboxesOf } from './listbox';
import { isChosen, offeredOptions } from './scan';

const OPTION_WAIT_MS = 1500;
const OPTION_POLL_MS = 25;
export const OPTION_NOT_FOUND: FillOutcome = { ok: false, reason: 'Option not found in list' };
const NO_RESUME: FillOutcome = { ok: false, reason: 'No resume selected' };
const NOT_ACCEPTED: FillOutcome = { ok: false, reason: 'Value was not accepted' };
export const WRONG_VALUE: FillOutcome = { ok: false, reason: 'Value does not fit this field' };

export function normalize(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

// Exact match first, then case-insensitive, then the one item that differs only by spacing or a dial code; never a partial match
function pickMatch<Item>(items: Item[], wanted: string, textOf: (item: Item) => string): Item | null {
  const target = normalize(wanted);
  const exact = items.find((item) => normalize(textOf(item)) === target);
  if (exact !== undefined) return exact;
  const lower = target.toLowerCase();
  const sameCase = items.find((item) => normalize(textOf(item)).toLowerCase() === lower);
  if (sameCase !== undefined) return sameCase;
  const plain = items.filter((item) => plainName(textOf(item)) === plainName(target));
  return plain.length === 1 ? (plain[0] ?? null) : null;
}

// The one option reading "<city>, <region>, ..." that names the most of the wanted regions; null when none or several tie
function pickPlace<Item>(items: Item[], city: string, within: string[], textOf: (item: Item) => string): Item | null {
  const regions = within.map((region) => region.toLowerCase());
  let best: Item[] = [];
  let bestHits = 0;
  for (const item of items) {
    const parts = normalize(textOf(item)).toLowerCase().split(/\s*,\s*/);
    if (parts[0] !== normalize(city).toLowerCase()) continue;
    const hits = parts.slice(1).filter((part) => regions.includes(part)).length;
    if (hits > bestHits) {
      best = [item];
      bestHits = hits;
    } else if (hits === bestHits) {
      best.push(item);
    }
  }
  return bestHits > 0 && best.length === 1 ? (best[0] ?? null) : null;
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

const FOCUS_SETTLE_MS = 50;
const COMBOBOX_ATTEMPTS = 2;
const UNTYPED_WAIT_MS = 250;
// A list that has not opened this long after the click is clicked once more
export const REOPEN_AFTER_MS = 300;
// Longest wait for a frame to receive the focus it asked for
const FOCUS_WAIT_MS = 400;
// Documents that stayed without focus after a field in them was focused, such as a page whose side panel holds the focus
const neverFocused = new WeakSet<Document>();

// Focuses a field as a click would, so that widgets such as react-select, which open only once focused, respond.
// A frame that takes focus from another gets it a moment later and would drop the field's focus mid-pick, so that is waited for.
// A page that is not the focused window gets no focus event from the browser at all, so the event is sent by hand.
export async function focusField(el: Element): Promise<void> {
  if (!(el instanceof HTMLElement)) return;
  const doc = el.ownerDocument;
  let seen = false;
  const note = () => {
    seen = true;
  };
  el.addEventListener('focus', note);
  const hadFocus = doc.hasFocus();
  el.focus({ preventScroll: true });
  if (!hadFocus && !neverFocused.has(doc)) {
    const deadline = Date.now() + FOCUS_WAIT_MS;
    while (!doc.hasFocus() && Date.now() < deadline) await sleep(OPTION_POLL_MS);
    if (!doc.hasFocus()) neverFocused.add(doc);
    else if (doc.activeElement !== el) el.focus({ preventScroll: true });
    // The widget records its late focus event a tick after it arrives; a click before that is not taken as one on a focused field
    await sleep(FOCUS_SETTLE_MS);
  }
  el.removeEventListener('focus', note);
  if (seen) return;
  el.dispatchEvent(new FocusEvent('focus'));
  el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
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

// Members are radio inputs, toggle buttons or role=radio elements
function fillRadio(members: Element[], wanted: string[]): FillOutcome {
  const match = pickFirstMatch(members, wanted, resolveOptionLabel);
  if (!match) return OPTION_NOT_FOUND;
  if (!isChosen(match) && match instanceof HTMLElement) match.click();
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

// Clicks a trigger again when it says its list is still shut, which happens when the first click came before the widget was ready
export function reopenIfShut(el: Element): void {
  if (el.getAttribute('aria-expanded') === 'false') mouseSequence(el);
}

// Waits for an option matching any of the spellings, or the place when regions are given.
// listed tells a list that showed other options from one that never showed any.
async function findComboboxOption(
  el: Element,
  before: Set<Element>,
  wanted: string[],
  within: string[],
  waitMs: number,
): Promise<{ match: Element | null; listed: boolean }> {
  const start = Date.now();
  const deadline = start + waitMs;
  const textOf = (option: Element) => option.textContent ?? '';
  let reopened = false;
  let listed = false;
  for (;;) {
    const options = candidateOptions(el, before);
    listed ||= options.length > 0;
    const match = pickFirstMatch(options, wanted, textOf) ?? (within.length > 0 && wanted[0] ? pickPlace(options, wanted[0], within, textOf) : null);
    if (match) return { match, listed };
    if (!reopened && options.length === 0 && Date.now() - start >= REOPEN_AFTER_MS) {
      reopened = true;
      reopenIfShut(el);
    }
    if (Date.now() >= deadline) return { match: null, listed };
    await sleep(OPTION_POLL_MS);
  }
}

// Opens the list and clicks the matching option; when the open list does not show it, each spelling is typed into an input in turn.
// The list is read before anything is typed because a widget may not filter on the text its options show.
// A list that never showed an option was not ready for the click, so the whole pick is tried once more.
async function fillCombobox(el: Element, wanted: string[], within: string[]): Promise<FillOutcome> {
  const before = new Set(el.ownerDocument.querySelectorAll('[role="option"]'));
  const priorText = el instanceof HTMLInputElement ? el.value : '';
  // null stands for looking at the list as it opened; only an input can be filtered by typing
  const typed = el instanceof HTMLInputElement ? [null, ...wanted] : [null];
  for (let attempt = 0; attempt < COMBOBOX_ATTEMPTS; attempt++) {
    await focusField(el);
    if (attempt === 0) mouseSequence(el);
    else reopenIfShut(el);
    // A list that shows options as it opens is working, whatever typing then filters out
    let listed = candidateOptions(el, before).length > 0;
    for (const text of typed) {
      if (el instanceof HTMLInputElement && text !== null) {
        setNativeValue(el, text);
        fire(el, 'input');
      }
      // An input's unfiltered list either shows the option at once or needs typing, so it gets a short look
      const waitMs = text === null && typed.length > 1 ? UNTYPED_WAIT_MS : OPTION_WAIT_MS;
      const found = await findComboboxOption(el, before, wanted, within, waitMs);
      if (found.match) {
        mouseSequence(found.match);
        return { ok: true };
      }
      listed ||= found.listed;
    }
    if (listed) break;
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
      return wanted === null ? WRONG_VALUE : fillCombobox(first, wanted, value.kind === 'text' ? (value.within ?? []) : []);
    }
    case 'monthYear':
      // Only the Workday module fills month and year groups
      return WRONG_VALUE;
    default:
      if (value.kind !== 'text') return WRONG_VALUE;
      return first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement ? fillTextLike(first, value.text) : WRONG_VALUE;
  }
}
