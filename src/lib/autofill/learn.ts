import type { FieldKind, ScannedField } from '../types';
import { DRAFT_HOST_ATTR } from './draftHost';
import { GENERIC_PLACEHOLDER, resolveOptionLabel } from './labels';
import { listboxesOf } from './listbox';
import { shownValue } from './probe';
import { canSave, MAX_LEARNED_LENGTH } from './savedAnswers';
import { optionText, PLACEHOLDER_OPTION } from './scan';
import { isSensitive } from './sensitive';

export interface LearnTarget {
  field: ScannedField;
  els: Element[];
}

export type OnLearn = (id: string, answer: string) => void;

const PICK_SETTLE_MS = 100;
const LEARNED_KINDS: FieldKind[] = ['text', 'url', 'select', 'radio', 'combobox'];
const CHOICE_KINDS: FieldKind[] = ['select', 'radio', 'combobox'];
const EVENTS = ['input', 'change', 'focusout', 'click', 'keydown'];

interface Armed {
  field: ScannedField;
  els: Element[];
  // What the field showed when armed, then the last value learned from it
  value: string;
  // A text field saw a trusted input since its last focusout
  typed: boolean;
  // A combobox was opened or keyed by the owner and its pick is not learned yet
  watching: boolean;
}

let armed: Armed[] = [];
let onLearn: OnLearn | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

function isPlaceholder(text: string): boolean {
  return GENERIC_PLACEHOLDER.test(text) || PLACEHOLDER_OPTION.test(text);
}

// The value a field shows as a person reads it: option text for a select, the label of the checked radio
function valueOf(field: ScannedField, els: Element[]): string {
  const first = els[0];
  if (!first) return '';
  switch (field.kind) {
    case 'select': {
      const option = first instanceof HTMLSelectElement ? first.options[first.selectedIndex] : undefined;
      return option && option.value !== '' ? optionText(option) : '';
    }
    case 'radio': {
      const checked = els.find((el) => el instanceof HTMLInputElement && el.checked);
      return checked ? resolveOptionLabel(checked) : '';
    }
    case 'combobox':
      return shownValue(first).replace(/\s+/g, ' ').trim();
    default:
      return first instanceof HTMLInputElement ? first.value.trim() : '';
  }
}

// Sends a value the owner put in the field, unless it is empty, unchanged, too long or sensitive
function offer(entry: Armed, raw: string): boolean {
  const value = raw.trim();
  const { field } = entry;
  if (value === '' || value === entry.value || value.length > MAX_LEARNED_LENGTH) return false;
  if (CHOICE_KINDS.includes(field.kind) && isPlaceholder(value)) return false;
  if (isSensitive({ kind: field.kind, label: field.label, value })) return false;
  entry.value = value;
  onLearn?.(field.id, value);
  return true;
}

// Option texts a typeable combobox could show after a pick, so typed search text is never taken for an answer
function knownOptions(entry: Armed, picked: string | null): Set<string> {
  const trigger = entry.els[0];
  const listed = trigger ? listboxesOf(trigger).flatMap((list) => Array.from(list.querySelectorAll('[role="option"]')).map(optionText)) : [];
  return new Set([...entry.field.options, ...listed, ...(picked === null ? [] : [picked])]);
}

function readCombobox(entry: Armed, picked: string | null): void {
  const trigger = entry.els[0];
  if (!trigger || !entry.watching || !armed.includes(entry)) return;
  const value = valueOf(entry.field, entry.els);
  // An input trigger is also the search box, so its text counts only after a pick in the list
  if (trigger instanceof HTMLInputElement && (picked === null || !knownOptions(entry, picked).has(value))) return;
  if (offer(entry, value)) entry.watching = false;
}

function onCombobox(entry: Armed, event: Event, path: EventTarget[], inField: boolean): void {
  const trigger = entry.els[0];
  if (!trigger) return;
  const lists = listboxesOf(trigger);
  const inList = lists.some((list) => path.includes(list));
  if ((event.type === 'click' || event.type === 'keydown') && (inField || inList)) entry.watching = true;
  if (!entry.watching) return;
  if (event.type === 'focusout' && inField) readCombobox(entry, null);
  if (event.type === 'click' && inList) {
    const option = path.find((node): node is Element => node instanceof Element && node.getAttribute('role') === 'option');
    const picked = option ? optionText(option) : null;
    const timer = setTimeout(() => {
      timers.delete(timer);
      readCombobox(entry, picked);
    }, PICK_SETTLE_MS);
    timers.add(timer);
  }
}

function fromDraftHost(path: EventTarget[]): boolean {
  return path.some((node) => node instanceof Element && node.hasAttribute(DRAFT_HOST_ATTR));
}

function handle(event: Event): void {
  if (event.isTrusted !== true) return;
  const path = event.composedPath();
  // A Draft button is Applykit's own, so using it is not the owner using a field
  if (fromDraftHost(path)) return;
  for (const entry of armed) {
    const inField = entry.els.some((el) => path.includes(el));
    switch (entry.field.kind) {
      case 'text':
      case 'url':
        if (!inField) break;
        if (event.type === 'input') entry.typed = true;
        if (event.type === 'focusout' && entry.typed) {
          entry.typed = false;
          offer(entry, valueOf(entry.field, entry.els));
        }
        break;
      case 'select':
      case 'radio':
        if (inField && event.type === 'change') offer(entry, valueOf(entry.field, entry.els));
        break;
      case 'combobox':
        onCombobox(entry, event, path, inField);
        break;
    }
  }
}

// Stops listening and forgets the armed fields
export function disarmLearning(): void {
  if (onLearn) EVENTS.forEach((type) => document.removeEventListener(type, handle, true));
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
  armed = [];
  onLearn = null;
}

// Listens for the owner's own edits to the given fields; only fields whose answer could be saved are armed
export function armLearning(targets: LearnTarget[], learn: OnLearn): void {
  disarmLearning();
  armed = targets
    .filter(({ field, els }) => els.length > 0 && LEARNED_KINDS.includes(field.kind) && canSave(field))
    .map(({ field, els }) => ({ field, els, value: valueOf(field, els), typed: false, watching: false }));
  if (armed.length === 0) return;
  onLearn = learn;
  EVENTS.forEach((type) => document.addEventListener(type, handle, true));
}
