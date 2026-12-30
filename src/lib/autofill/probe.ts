import type { ScannedField } from '../types';
import { candidateOptions, fire, focusField, mouseSequence, pressKey, REOPEN_AFTER_MS, reopenIfShut, setNativeValue, sleep } from './fill';
import { listboxesOf } from './listbox';
import { optionText } from './scan';

const OPTION_WAIT_MS = 1500;
const EMPTY_LISTBOX_MS = 400;
const CLOSE_WAIT_MS = 100;
const POLL_MS = 25;
const FRAME_BUDGET_MS = 6000;

export interface ProbeResult {
  options: string[];
  changed: boolean;
}

// What the field shows: an input's value, else the trigger's text
export function shownValue(el: Element): string {
  if (el instanceof HTMLInputElement) return el.value;
  return optionText(el);
}

function isShown(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (node.hasAttribute('hidden') || getComputedStyle(node).display === 'none') return false;
  }
  return el.isConnected;
}

// Waits for options to show up; stops at the deadline, or early when a listbox is there but stays empty
async function waitForOptions(trigger: Element, before: Set<Element>, deadline: number): Promise<string[]> {
  const start = Date.now();
  let reopened = false;
  for (;;) {
    const options = candidateOptions(trigger, before);
    if (options.length > 0) return options.map(optionText);
    const now = Date.now();
    if (now >= deadline) return [];
    if (!reopened && now - start >= REOPEN_AFTER_MS) {
      reopened = true;
      reopenIfShut(trigger);
    }
    if (now - start >= EMPTY_LISTBOX_MS && listboxesOf(trigger).length > 0) return [];
    await sleep(POLL_MS);
  }
}

// Escape on the focused element when focus is inside the open list, else on the trigger; blur when the list stays open
async function closeList(trigger: Element, before: Set<Element>): Promise<void> {
  const appeared = Array.from(trigger.ownerDocument.querySelectorAll('[role="option"]')).filter((option) => !before.has(option));
  const lists = [...listboxesOf(trigger), ...appeared];
  const active = trigger.ownerDocument.activeElement;
  const target = active && lists.some((list) => list.contains(active)) ? active : trigger;
  pressKey(target, 'Escape');
  await sleep(CLOSE_WAIT_MS);
  if (candidateOptions(trigger, before).some(isShown) && trigger instanceof HTMLElement) trigger.blur();
}

async function probe(field: ScannedField, els: Element[], deadline: number): Promise<ProbeResult> {
  const trigger = els[0];
  if (!trigger) return { options: [], changed: false };
  const before = new Set(trigger.ownerDocument.querySelectorAll('[role="option"]'));
  const shownBefore = shownValue(trigger);
  await focusField(trigger);
  mouseSequence(trigger);
  const options = await waitForOptions(trigger, before, deadline);
  await closeList(trigger, before);
  if (shownValue(trigger) === shownBefore) return { options, changed: false };
  // Typed text is put back; any other widget keeps what the site set and is reported
  if (field.typeable && trigger instanceof HTMLInputElement) {
    setNativeValue(trigger, shownBefore);
    fire(trigger, 'input');
    return { options, changed: false };
  }
  return { options, changed: true };
}

// Opens a dropdown, reads its options and closes it again; never highlights or clicks an option
export function probeOptions(field: ScannedField, els: Element[]): Promise<ProbeResult> {
  return probe(field, els, Date.now() + OPTION_WAIT_MS);
}

function needsProbe(field: ScannedField, els: Element[], owned: Set<Element>): boolean {
  return field.kind === 'combobox' && field.options.length === 0 && !field.hasValue && !els.some((el) => owned.has(el));
}

// Probes lazy dropdowns one at a time within the frame's time budget; fields not reached keep no options
export async function probeFields(
  fields: ScannedField[],
  elements: Map<string, Element[]>,
  owned: Set<Element>,
): Promise<{ fields: ScannedField[]; changed: string[] }> {
  const budgetEnd = Date.now() + FRAME_BUDGET_MS;
  const probed: ScannedField[] = [];
  const changed: string[] = [];
  for (const field of fields) {
    const els = elements.get(field.id) ?? [];
    if (!needsProbe(field, els, owned) || Date.now() >= budgetEnd) {
      probed.push(field);
      continue;
    }
    const result = await probe(field, els, Math.min(Date.now() + OPTION_WAIT_MS, budgetEnd));
    probed.push(result.options.length > 0 ? { ...field, options: result.options } : field);
    if (result.changed) changed.push(field.id);
  }
  return { fields: probed, changed };
}
