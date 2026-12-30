import { browser } from 'wxt/browser';
import type { FieldKind, ScannedField } from '../types';
import { GENERIC_PLACEHOLDER, resolveGroupLabel, resolveLabel, resolveOptionLabel, resolveSection } from './labels';
import { listboxesOf } from './listbox';

export interface ScanOptions {
  checkGeometry?: boolean;
  shadowRootOf?: (el: Element) => ShadowRoot | null;
}

export interface ScanResult {
  fields: ScannedField[];
  elements: Map<string, Element[]>;
}

// Fields a site module found, and every element it handles itself
export interface ExtraScan extends ScanResult {
  owned: Set<Element>;
}

const SKIPPED_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
export const PLACEHOLDER_OPTION = /^(select|choose)( one| an? \w+)?\W*$|^please (select|choose)\b|^--/i;
// autocomplete tokens that mark a secret; cc- covers every card detail
const SECRET_AUTOCOMPLETE = new Set(['current-password', 'new-password', 'one-time-code']);
const CANDIDATE_SELECTOR = 'input, select, textarea, [role="combobox"], button[aria-haspopup="listbox"], button[aria-pressed], [role="radio"]';
const TOGGLE_GROUP_SELECTOR = '[role="group"], [role="radiogroup"]';
const CHECKBOX_GROUP_SELECTOR = 'fieldset, [role="group"][aria-labelledby]';
// The pick a select widget such as react-select shows beside its empty input
const SHOWN_PICK_SELECTOR = '[class*="single-value"], [class*="singleValue"], [class*="multi-value"], [class*="multiValue"]';
// No word boundary at the end: the heading's text runs straight into the paragraph after it
const PARSER_UPLOAD = /\bautofill (from|with) (your |my )?(resume|cv)/i;
const MAX_PARSER_ANCESTOR_STEPS = 3;

let nextId = 1;
const idsByElement = new WeakMap<Element, string>();

function defaultShadowRootOf(el: Element): ShadowRoot | null {
  if (browser.dom?.openOrClosedShadowRoot) {
    try {
      return browser.dom.openOrClosedShadowRoot(el as HTMLElement);
    } catch {
      // The test environment's chrome stub throws; fall back to open roots
    }
  }
  return el.shadowRoot;
}

export function idFor(el: Element): string {
  let id = idsByElement.get(el);
  if (!id) {
    id = `af-${nextId++}`;
    idsByElement.set(el, id);
  }
  return id;
}

function parentAcrossShadow(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

// A clip rect with all four edges equal leaves nothing visible, for example rect(0, 0, 0, 0) or rect(1px, 1px, 1px, 1px)
function isEmptyClip(clip: string): boolean {
  const edges = /^rect\(([^)]*)\)/.exec(clip)?.[1]?.split(/[\s,]+/).filter(Boolean);
  return !!edges && edges.length === 4 && edges.every((edge) => parseFloat(edge) === parseFloat(edges[0] ?? ''));
}

export function hiddenByStyle(el: Element): boolean {
  for (let node: Element | null = el; node; node = parentAcrossShadow(node)) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return true;
    if (isEmptyClip(style.clip) || /^inset\(\s*50%/.test(style.clipPath)) return true;
    if (node.getAttribute('aria-hidden') === 'true') return true;
  }
  return false;
}

function hiddenByGeometry(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 1 || rect.height <= 1) return true;
  const doc = el.ownerDocument.documentElement;
  const left = rect.left + window.scrollX;
  const top = rect.top + window.scrollY;
  if (rect.right + window.scrollX <= 0 || rect.bottom + window.scrollY <= 0 || left >= doc.scrollWidth || top >= doc.scrollHeight) {
    return true;
  }
  // An ancestor that clips its overflow and has no width or height shows none of its content
  for (let node = parentAcrossShadow(el); node; node = parentAcrossShadow(node)) {
    const style = getComputedStyle(node);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const box = node.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return true;
  }
  return false;
}

// The label a custom-styled radio or checkbox shows in place of its hidden input, else the element itself
function visibilityTarget(el: Element): Element {
  if (!(el instanceof HTMLInputElement) || (el.type !== 'radio' && el.type !== 'checkbox')) return el;
  const tree = el.getRootNode() as Document | ShadowRoot;
  const forLabel = el.id
    ? Array.from(tree.querySelectorAll('label')).find((label) => label.getAttribute('for') === el.id)
    : undefined;
  // An empty label draws nothing, so the box the site styles around the input stands in for it
  if (forLabel && optionText(forLabel) === '') return el.closest('label') ?? el.parentElement ?? el;
  return forLabel ?? el.closest('label') ?? el;
}

function isHidden(el: Element, checkGeometry: boolean): boolean {
  if (el instanceof HTMLInputElement && el.type === 'file') return false;
  const target = visibilityTarget(el);
  if (hiddenByStyle(target)) return true;
  return checkGeometry && hiddenByGeometry(target);
}

// A password input, or any control whose autocomplete names a password, a one-time code or a card detail
function isSecret(el: Element): boolean {
  if (el instanceof HTMLInputElement && el.type === 'password') return true;
  const tokens = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
  return tokens.some((token) => SECRET_AUTOCOMPLETE.has(token) || token.startsWith('cc-'));
}

// Toggle buttons that work as one question: two or more buttons with text and aria-pressed in the same role=group
function toggleGroupOf(el: Element): Element | null {
  if (!(el instanceof HTMLButtonElement) || !el.hasAttribute('aria-pressed')) return null;
  const group = el.closest(TOGGLE_GROUP_SELECTOR);
  if (!group) return null;
  const toggles = Array.from(group.querySelectorAll('button[aria-pressed]'));
  return toggles.length > 1 && toggles.every((toggle) => optionText(toggle) !== '') ? group : null;
}

// True when a radio, a toggle button or a role=radio element is the chosen one
export function isChosen(el: Element): boolean {
  if (el instanceof HTMLInputElement) return el.checked;
  return el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true';
}

// A file input that feeds the site's own resume parser, which would overwrite answers already typed
function isParserUpload(el: Element): boolean {
  if (!(el instanceof HTMLInputElement) || el.type !== 'file') return false;
  let node = el.parentElement;
  for (let step = 0; step < MAX_PARSER_ANCESTOR_STEPS && node; step++, node = node.parentElement) {
    if (node.querySelectorAll('input[type="file"]').length > 1) return false;
    if (PARSER_UPLOAD.test(node.textContent ?? '')) return true;
  }
  return false;
}

// The fieldset or labelled group a checkbox shares with other checkboxes and with no other kind of control
function checkboxGroupOf(el: Element): Element | null {
  const group = el.closest(CHECKBOX_GROUP_SELECTOR);
  if (!group) return null;
  const controls = Array.from(group.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"]'));
  return controls.length > 1 && controls.every((control) => control instanceof HTMLInputElement && control.type === 'checkbox') ? group : null;
}

function kindOf(el: Element): FieldKind | null {
  if (isSecret(el)) return null;
  if (el.getAttribute('role') === 'combobox') return 'combobox';
  if (el.getAttribute('role') === 'radio' && !(el instanceof HTMLInputElement)) return 'radio';
  if (toggleGroupOf(el)) return 'radio';
  if (el instanceof HTMLButtonElement) return el.getAttribute('aria-haspopup') === 'listbox' ? 'combobox' : null;
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  if (!(el instanceof HTMLInputElement) || SKIPPED_INPUT_TYPES.has(el.type)) return null;
  switch (el.type) {
    case 'email':
    case 'tel':
    case 'url':
    case 'number':
    case 'radio':
    case 'checkbox':
    case 'file':
      return el.type;
    case 'date':
    case 'datetime-local':
    case 'month':
    case 'week':
    case 'time':
      return 'date';
    default:
      return 'text';
  }
}

export function optionText(option: Element): string {
  return (option.textContent ?? '').replace(/\s+/g, ' ').trim();
}

// role=option elements a person could pick: not disabled, not empty and not a placeholder such as "Select One"
export function offeredOptions(scope: ParentNode): Element[] {
  return Array.from(scope.querySelectorAll('[role="option"]')).filter((option) => {
    const text = optionText(option);
    return option.getAttribute('aria-disabled') !== 'true' && text !== '' && !PLACEHOLDER_OPTION.test(text);
  });
}

function listboxOptions(el: Element): string[] {
  return listboxesOf(el).flatMap((listbox) => offeredOptions(listbox).map(optionText));
}

function optionsOf(kind: FieldKind, members: Element[]): string[] {
  const first = members[0];
  if (!first) return [];
  if (kind === 'select') {
    return Array.from((first as HTMLSelectElement).options)
      .filter((option) => option.value !== '')
      .map((option) => (option.textContent ?? '').trim())
      .filter((text) => !PLACEHOLDER_OPTION.test(text));
  }
  if (kind === 'radio' || kind === 'checkboxGroup') return members.map(resolveOptionLabel).filter(Boolean);
  if (kind === 'combobox') return listboxOptions(first);
  return [];
}

function hasValueOf(kind: FieldKind, members: Element[]): boolean {
  const first = members[0];
  if (!first) return false;
  switch (kind) {
    case 'textarea':
    case 'text':
    case 'email':
    case 'tel':
    case 'url':
    case 'number':
    case 'date':
      return (first as HTMLInputElement | HTMLTextAreaElement).value.trim() !== '';
    case 'select': {
      const selected = (first as HTMLSelectElement).selectedOptions[0];
      return !!selected && selected.value !== '' && !PLACEHOLDER_OPTION.test((selected.textContent ?? '').trim());
    }
    case 'radio':
    case 'checkbox':
    case 'checkboxGroup':
      return members.some(isChosen);
    case 'file':
      return ((first as HTMLInputElement).files?.length ?? 0) > 0;
    case 'combobox': {
      if (first instanceof HTMLInputElement) return first.value.trim() !== '' || hasShownPick(first);
      if (!(first instanceof HTMLButtonElement)) return false;
      const shown = optionText(first);
      return shown !== '' && !GENERIC_PLACEHOLDER.test(shown);
    }
    default:
      return false;
  }
}

// True when the widget around an empty input shows a picked value
function hasShownPick(input: Element): boolean {
  const control = input.closest('[class*="control"]');
  return !!control && Array.from(control.querySelectorAll(SHOWN_PICK_SELECTOR)).some((pick) => optionText(pick) !== '');
}

function maxLengthOf(el: Element): number | null {
  const raw = el.getAttribute('maxlength');
  if (raw === null) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0 ? null : parsed;
}

function isRequired(members: Element[]): boolean {
  return members.some((member) => (member as HTMLInputElement).required || member.getAttribute('aria-required') === 'true');
}

// Candidate controls of a document or shadow root, with the contents of nested shadow roots in document order
function collectCandidates(root: Document | ShadowRoot, shadowRootOf: (el: Element) => ShadowRoot | null): Element[] {
  const found: Element[] = [];
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.matches(CANDIDATE_SELECTOR)) found.push(el);
    const shadow = shadowRootOf(el);
    if (shadow) found.push(...collectCandidates(shadow, shadowRootOf));
  }
  return found;
}

function getOrCreate<Entry>(map: Map<Node, Map<string, Entry>>, scope: Node): Map<string, Entry> {
  let groups = map.get(scope);
  if (!groups) {
    groups = new Map();
    map.set(scope, groups);
  }
  return groups;
}

// Where a radio, checkbox or toggle is grouped and under which key; null for a control that stands alone
function groupOf(el: Element, kind: FieldKind): { scope: Node; key: string } | null {
  if (kind !== 'radio' && kind !== 'checkbox') return null;
  if (!(el instanceof HTMLInputElement)) {
    const scope = toggleGroupOf(el) ?? el.closest(TOGGLE_GROUP_SELECTOR);
    return scope ? { scope, key: 'toggle' } : null;
  }
  const shared = kind === 'checkbox' ? checkboxGroupOf(el) : null;
  if (shared) return { scope: shared, key: 'checkbox' };
  return el.name ? { scope: el.form ?? el.getRootNode(), key: `${kind}:${el.name}` } : null;
}

export function scanFields(root: Document, opts: ScanOptions = {}): ScanResult {
  const checkGeometry = opts.checkGeometry ?? true;
  const shadowRootOf = opts.shadowRootOf ?? defaultShadowRootOf;
  const fields: ScannedField[] = [];
  const elements = new Map<string, Element[]>();

  type Entry = { kind: FieldKind; members: Element[] };
  const entries: Entry[] = [];
  // Radios and checkboxes with the same name in the same form (or root) share one entry
  const grouped = new Map<Node, Map<string, Entry>>();

  for (const el of collectCandidates(root, shadowRootOf)) {
    const kind = kindOf(el);
    if (!kind || isHidden(el, checkGeometry) || isParserUpload(el)) continue;
    const group = groupOf(el, kind);
    const groups = group ? getOrCreate(grouped, group.scope) : null;
    const key = group?.key ?? '';
    const existing = groups?.get(key);
    if (existing) {
      existing.members.push(el);
      continue;
    }
    const entry: Entry = { kind, members: [el] };
    entries.push(entry);
    groups?.set(key, entry);
  }

  for (const entry of entries) {
    const kind: FieldKind = entry.kind === 'checkbox' && entry.members.length > 1 ? 'checkboxGroup' : entry.kind;
    const first = entry.members[0];
    if (!first) continue;
    const id = idFor(first);
    const label = kind === 'radio' || kind === 'checkboxGroup' ? resolveGroupLabel(entry.members) : resolveLabel(first);
    fields.push({
      id,
      label,
      kind,
      options: optionsOf(kind, entry.members),
      required: isRequired(entry.members),
      maxLength: maxLengthOf(first),
      hasValue: hasValueOf(kind, entry.members),
      section: resolveSection(first, label),
      typeable: first instanceof HTMLInputElement,
    });
    elements.set(id, entry.members);
  }

  return { fields, elements };
}

// Adds a site module's fields to the generic scan. Generic fields on owned elements give way, and the rest are
// relabelled when relabel gives a label; module fields on elements the generic scan never saw are hidden and left out.
export function mergeScan(base: ScanResult, extra: ExtraScan, relabel: (el: Element) => string | null): ScanResult {
  const seen = new Set(Array.from(base.elements.values()).flat());
  const entries: Array<{ field: ScannedField; els: Element[] }> = [];
  for (const field of base.fields) {
    const els = base.elements.get(field.id) ?? [];
    if (els.some((el) => extra.owned.has(el))) continue;
    const label = els[0] ? relabel(els[0]) : null;
    entries.push({ field: label === null || !els[0] ? field : { ...field, label, section: resolveSection(els[0], label) }, els });
  }
  for (const field of extra.fields) {
    const els = extra.elements.get(field.id) ?? [];
    if (els.some((el) => seen.has(el))) entries.push({ field, els });
  }
  entries.sort((a, b) => {
    if (!a.els[0] || !b.els[0]) return 0;
    return a.els[0].compareDocumentPosition(b.els[0]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });

  const elements = new Map(entries.map(({ field, els }) => [field.id, els]));
  return { fields: entries.map(({ field }) => field), elements };
}
