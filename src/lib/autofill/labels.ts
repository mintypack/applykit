const CONTROL_SELECTOR = 'input, select, textarea, button';
const BUTTON_LIKE_SELECTOR = 'a, [role="button"]';
const MAX_ANCESTOR_STEPS = 3;
const MAX_GROUP_ANCESTOR_STEPS = 5;

// Placeholders that describe the input action instead of naming the field
export const GENERIC_PLACEHOLDER = /^(type|enter|write)( your)? (response|answer|here|text)|^your answer$|^select\b|^choose\b|^start typing\b|^search\b|^\.\.\.$/i;

function cleanLabel(text: string): string {
  return text
    .replace(/[*\u2731]/g, '')
    .replace(/\(required\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*:$/, '')
    .trim();
}

// Elements in the same tree (document or shadow root) as el
function treeOf(el: Element): Document | ShadowRoot {
  return el.getRootNode() as Document | ShadowRoot;
}

function byId(tree: Document | ShadowRoot, id: string): Element | null {
  return tree.querySelector(`[id="${id.replace(/["\\]/g, '\\$&')}"]`);
}

// Text of an element without the text of form controls nested inside it
function textWithoutControls(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(CONTROL_SELECTOR).forEach((control) => control.remove());
  return clone.textContent ?? '';
}

function labelledByText(el: Element): string {
  const ids = el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) ?? [];
  const tree = treeOf(el);
  const texts = ids.map((id) => {
    const target = byId(tree, id);
    return target ? textWithoutControls(target) : '';
  });
  return cleanLabel(texts.join(' '));
}

export function labelForText(el: Element): string {
  if (!el.id) return '';
  const labels = Array.from(treeOf(el).querySelectorAll('label')).filter(
    (label) => label.getAttribute('for') === el.id,
  );
  return cleanLabel(labels.map(textWithoutControls).join(' '));
}

// Text of the label before the control when there is any, since text after it can be help or status text
function wrappingLabelText(el: Element): string {
  const label = el.closest('label');
  if (!label) return '';
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  const before: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const precedes = el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING;
    if (precedes && !node.parentElement?.closest(`${CONTROL_SELECTOR}, ${BUTTON_LIKE_SELECTOR}`)) {
      before.push(node.textContent ?? '');
    }
  }
  return cleanLabel(before.join(' ')) || cleanLabel(textWithoutControls(label));
}

function ariaLabelText(el: Element): string {
  return cleanLabel(el.getAttribute('aria-label') ?? '');
}

function legendText(el: Element): string {
  const legend = el.closest('fieldset')?.querySelector(':scope > legend');
  return legend ? cleanLabel(textWithoutControls(legend)) : '';
}

// Label of the closest labelled role=group or role=radiogroup ancestor
function groupRoleText(el: Element): string {
  const group = el.closest('[role="group"], [role="radiogroup"]');
  if (!group) return '';
  return labelledByText(group) || ariaLabelText(group);
}

// True for a label that names no control: it wraps none and its for attribute matches no element
function isUnboundLabel(el: Element): boolean {
  if (!(el instanceof HTMLLabelElement) || el.querySelector(CONTROL_SELECTOR)) return false;
  const target = el.getAttribute('for');
  return !target || byId(treeOf(el), target) === null;
}

// Text of an unbound label among the earlier siblings of el or of up to 3 ancestors; a sibling holding another control ends the search
function unboundLabelText(el: Element): string {
  let current: Element | null = el;
  for (let step = 0; step <= MAX_ANCESTOR_STEPS && current; step++) {
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (isUnboundLabel(sibling)) {
        const text = cleanLabel(sibling.textContent ?? '');
        if (text) return text;
      }
      if (sibling.matches(CONTROL_SELECTOR) || sibling.querySelector(CONTROL_SELECTOR)) return '';
    }
    current = current.parentElement;
  }
  return '';
}

function placeholderText(el: Element): string {
  const text = cleanLabel(el.getAttribute('placeholder') ?? '');
  return GENERIC_PLACEHOLDER.test(text) ? '' : text;
}

// Text of the nearest preceding sibling with text, checking the element and up to 3 ancestors
function precedingBlockText(el: Element, maxSteps = MAX_ANCESTOR_STEPS): string {
  let current: Element | null = el;
  for (let step = 0; step <= maxSteps && current; step++) {
    let sibling = current.previousSibling;
    while (sibling) {
      if (sibling.nodeType === Node.ELEMENT_NODE || sibling.nodeType === Node.TEXT_NODE) {
        const text = cleanLabel(
          sibling instanceof Element ? textWithoutControls(sibling) : (sibling.textContent ?? ''),
        );
        if (text) return text;
      }
      sibling = sibling.previousSibling;
    }
    current = current.parentElement;
  }
  return '';
}

// For radios, checkboxes and files the element's own label describes an option or a button, so the group label comes first
function isGroupedKind(el: Element): boolean {
  return el instanceof HTMLInputElement && ['radio', 'checkbox', 'file'].includes(el.type);
}

export function resolveLabel(el: Element): string {
  const sources: Array<(e: Element) => string> = [
    labelledByText,
    labelForText,
    wrappingLabelText,
    ariaLabelText,
    legendText,
    unboundLabelText,
    placeholderText,
    precedingBlockText,
  ];
  if (isGroupedKind(el)) sources.unshift(legendText, groupRoleText);
  for (const source of sources) {
    const text = source(el);
    if (text) return text;
  }
  return '';
}

// The closest element that contains every member, or the member itself when there is one
function commonAncestor(members: Element[]): Element | null {
  let ancestor: Element | null = members[0] ?? null;
  while (ancestor && !members.every((member) => ancestor?.contains(member))) ancestor = ancestor.parentElement;
  return ancestor;
}

// Label of a radio or checkbox group: legend, group role, an unbound label before the first member,
// or the text block preceding the element that holds every member
export function resolveGroupLabel(members: Element[]): string {
  const first = members[0];
  if (!first) return '';
  const holder = members.length > 1 ? commonAncestor(members) : null;
  return (
    legendText(first) ||
    groupRoleText(first) ||
    unboundLabelText(first) ||
    (holder ? precedingBlockText(holder) : '') ||
    precedingBlockText(first, MAX_GROUP_ANCESTOR_STEPS) ||
    resolveLabel(first)
  );
}

// Text describing one option of a radio or checkbox group; a toggle button or role=radio element is named by its own text
export function resolveOptionLabel(el: Element): string {
  if (!(el instanceof HTMLInputElement)) return ariaLabelText(el) || cleanLabel(el.textContent ?? '');
  const text = labelForText(el) || wrappingLabelText(el) || ariaLabelText(el);
  return text || cleanLabel(el.getAttribute('value') ?? '');
}

const SECTION_HEADING_SELECTOR = 'h1, h2, h3, h4';
const SECTION_GROUP_SELECTOR = 'fieldset, [role="group"][aria-labelledby], [role="radiogroup"][aria-labelledby]';

function groupText(group: Element): string {
  if (group instanceof HTMLFieldSetElement) {
    const legend = group.querySelector(':scope > legend');
    return legend ? cleanLabel(textWithoutControls(legend)) : '';
  }
  return labelledByText(group);
}

// Last h1 to h4 before el inside its form, or inside its document or shadow root when there is no form
function precedingHeading(el: Element): Element | null {
  const scope = el.closest('form') ?? treeOf(el);
  const headings = Array.from(scope.querySelectorAll(SECTION_HEADING_SELECTOR));
  let found: Element | null = null;
  for (const heading of headings) {
    if (heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) found = heading;
    else break;
  }
  return found;
}

// Text of the section a field sits in: enclosing fieldset legends and labelled groups, and the nearest preceding heading, nearest first
export function resolveSection(el: Element, label: string): string {
  const candidates: Element[] = [];
  for (let group = el.closest(SECTION_GROUP_SELECTOR); group; group = group.parentElement?.closest(SECTION_GROUP_SELECTOR) ?? null) {
    candidates.push(group);
  }
  const heading = precedingHeading(el);
  if (heading) {
    // A heading inside a group is more specific than that group's own label
    const enclosing = candidates.findIndex((group) => group.contains(heading));
    candidates.splice(enclosing === -1 ? candidates.length : enclosing, 0, heading);
  }
  for (const candidate of candidates) {
    const text = candidate === heading ? cleanLabel(candidate.textContent ?? '') : groupText(candidate);
    if (text && text !== label) return text;
  }
  return '';
}
